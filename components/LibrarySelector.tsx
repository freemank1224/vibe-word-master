import React, { useState, useRef, useEffect } from 'react';
import { importDictionaryWords, verifyAllLibraries, LibraryVerificationResult, DICTIONARY_CONFIG, fetchLocalWordList } from '../services/dataService';
import type { WordEntry } from '../types';
import { reconcileLibrarySelection } from '../services/libraryVerification';
import { WORD_LEARNING_CONFIG } from '../config/wordLearningConfig';
import { useLanguage } from '../contexts/LanguageContext';
import { HoverTranslationText } from './HoverTranslationText';

// Use centralized dictionary config
const DICTIONARIES = DICTIONARY_CONFIG;

// Completeness threshold from config - library must have at least this % of words to be "installed"
const COMPLETENESS_THRESHOLD = WORD_LEARNING_CONFIG.library.completenessThreshold;

interface LibrarySelectorProps {
    selectedLibraries: Set<string>;
    onChange: (libraries: Set<string>) => void;
    availableLibraries: string[];
    userId: string;
    words?: readonly WordEntry[];
    onImportComplete?: () => Promise<WordEntry[] | void> | void;
}

export const LibrarySelector: React.FC<LibrarySelectorProps> = ({ 
    selectedLibraries, 
    onChange,
    availableLibraries,
    words,
    userId,
    onImportComplete
}) => {
    const { isZh } = useLanguage();
    const [isOpen, setIsOpen] = useState(false);
    const dropdownRef = useRef<HTMLDivElement>(null);
    const [downloadStatus, setDownloadStatus] = useState<Record<string, 'idle' | 'loading' | 'success' | 'error'>>({});
    
    // Use the complete visible library, never the filtered search results.
    // Only check when the menu or a selected built-in library needs it.
    const snapshot = words ?? availableLibraries;
    const [verification, setVerification] = useState<{
        userId: string;
        snapshot: typeof snapshot;
        results: Record<string, LibraryVerificationResult>;
    }>();
    const shouldVerify = isOpen || DICTIONARIES.some(dict => selectedLibraries.has(dict.tag));
    const current = verification && verification.userId === userId && verification.snapshot === snapshot ? verification.results : null;
    const verifiedLibraries = current ?? {};
    const isVerifying = !!userId && shouldVerify && !current;
    const latest = useRef<{ userId: string; selectedLibraries: Set<string> } | null>(null);
    useEffect(() => {
        latest.current = { userId, selectedLibraries };
        return () => { latest.current = null; };
    }, [userId, selectedLibraries]);

    useEffect(() => {
        if (!userId || !shouldVerify || current) return;
        let active = true;
        void verifyAllLibraries(userId, words).then(results => {
            if (active) setVerification({ userId, snapshot, results });
        });
        return () => { active = false; };
    }, [userId, snapshot, words, shouldVerify, current]);

    // Close on click outside
    useEffect(() => {
        const handleClickOutside = (event: MouseEvent) => {
            if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
                setIsOpen(false);
            }
        };
        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, []);

    // Helper: Check if a library is considered "installed" (complete enough)
    const isLibraryComplete = (tag: string): boolean => {
        const result = verifiedLibraries[tag];
        if (!result) return false;
        return result.completionRate >= COMPLETENESS_THRESHOLD;
    };

    useEffect(() => {
        if (!current) return;
        const next = reconcileLibrarySelection(selectedLibraries, current, COMPLETENESS_THRESHOLD);
        if (next !== selectedLibraries) onChange(next);
    }, [current, selectedLibraries, onChange]);

    const toggleLibrary = (lib: string) => {
        const newSet = new Set(selectedLibraries);
        
        if (lib === 'All') {
            if (newSet.has('All')) {
                newSet.clear();
                newSet.add('Custom'); // Default fallback
            } else {
                newSet.clear();
                newSet.add('All');
            }
        } else {
            if (newSet.has('All')) {
                newSet.delete('All');
                newSet.clear();
                newSet.add(lib);
            } else {
                if (newSet.has(lib)) {
                    newSet.delete(lib);
                } else {
                    newSet.add(lib);
                }
            }
        }
        
        if (newSet.size === 0) newSet.add('Custom');
        onChange(newSet);
    };

    const handleImport = async (e: React.MouseEvent, dict: typeof DICTIONARIES[0]) => {
        e.stopPropagation(); // Prevent toggling the dropdown item click
        if (!userId || isVerifying || downloadStatus[dict.tag] === 'loading') return;

        setDownloadStatus(prev => ({ ...prev, [dict.tag]: 'loading' }));
        try {
            // Fetch from local gold standard wordlist file
            const wordList = await fetchLocalWordList(dict.localPath);
            
            if (wordList.length === 0) {
                throw new Error(`Failed to load wordlist from ${dict.localPath}`);
            }

            if (latest.current?.userId !== userId) return;
            await importDictionaryWords(userId, wordList, dict.tag);
            const refreshed = await onImportComplete?.();
            if (latest.current?.userId !== userId) return;
            if (words && !refreshed) throw new Error('Unable to refresh the imported library');

            // Reuse the required application refresh, including partial writes.
            const results = await verifyAllLibraries(userId, refreshed || undefined);
            if (latest.current?.userId !== userId) return;
            if (!words) setVerification({ userId, snapshot, results });
            const selected = latest.current.selectedLibraries;
            const next = reconcileLibrarySelection(selected, results, COMPLETENESS_THRESHOLD, dict.tag);
            if (next !== selected) onChange(next);
            setDownloadStatus(prev => ({ ...prev, [dict.tag]: 'success' }));
        } catch (e) {
            console.error(e);
            setDownloadStatus(prev => ({ ...prev, [dict.tag]: 'error' }));
        }
    };

    const isAll = selectedLibraries.has('All');
    
    // Filter installed dictionaries (those with >= COMPLETENESS_THRESHOLD)
    const installedDictionaries = DICTIONARIES.filter(d => isLibraryComplete(d.tag));
    const verificationFailed = DICTIONARIES.some(d => verifiedLibraries[d.tag]?.status === 'error');
    
    // Incomplete dictionaries - have some words but not complete
    const incompleteDictionaries = DICTIONARIES.filter(d => {
        const result = verifiedLibraries[d.tag];
        return result && result.completionRate > 0 && result.completionRate < COMPLETENESS_THRESHOLD;
    });
    
    // Uninstalled dictionaries - no words at all
    const uninstalledDictionaries = DICTIONARIES.filter(d => {
        const result = verifiedLibraries[d.tag];
        return result && result.status !== 'error' && result.completionRate === 0;
    });
    
    // Custom is always available if there are custom words
    const hasCustomWords = availableLibraries.includes('Custom');
    
    // Build the final installed set: Custom + installed dictionaries
    const installedSet = new Set<string>();
    if (hasCustomWords) {
        installedSet.add('Custom');
    }
    installedDictionaries.forEach(d => installedSet.add(d.tag));
    
    // Map installed tags to display names if possible
    const getDisplayName = (tag: string) => {
        const found = DICTIONARIES.find(d => d.tag === tag);
        if (tag === 'Custom') return isZh ? '自定义词库' : 'Custom';
        if (tag === 'All') return isZh ? '全部词库' : 'All Libraries';
        if (!found) return tag;
        const chineseName = found.name.match(/\(([^)]+)\)/)?.[1];
        return isZh ? chineseName || found.name : found.name.replace(/\s*\([^)]*\)/g, '');
    };

    return (
        <div className={`bg-light-charcoal p-5 rounded-2xl border border-mid-charcoal shadow-lg mb-6`} ref={dropdownRef}>
                 <h3 className="font-headline text-xl text-electric-blue mb-4 flex items-center gap-2">
                <span className="material-symbols-outlined">library_books</span>
                     <HoverTranslationText text="LIBRARIES" translation="词库" />
                {isVerifying && (
                    <span className="material-symbols-outlined text-sm text-mid-grey animate-spin">refresh</span>
                )}
            </h3>
            
            <div className="relative">
                <button 
                    onClick={() => setIsOpen(!isOpen)}
                    className="w-full bg-dark-charcoal border border-mid-charcoal hover:border-electric-blue rounded-lg px-4 py-3 text-white text-left flex justify-between items-center transition-colors"
                >
                    <span className="truncate pr-2 font-mono">
                        {isAll ? <HoverTranslationText text="All Libraries" translation="全部词库" /> : Array.from(selectedLibraries).filter((lib: string) => lib === 'Custom' || !current || current[lib]?.status === 'error' || isLibraryComplete(lib)).map(getDisplayName).join(', ') || getDisplayName('Custom')}
                    </span>
                    <span className="material-symbols-outlined text-mid-grey">
                        {isOpen ? 'expand_less' : 'expand_more'}
                    </span>
                </button>

                {isOpen && (
                    <div className="absolute top-full left-0 right-0 mt-2 bg-mid-charcoal border border-mid-charcoal rounded-lg shadow-xl z-50 overflow-hidden max-h-80 overflow-y-auto">
                        <div className="p-2 space-y-1">
                            {/* All Libraries Option */}
                            <label className="flex items-center p-2 hover:bg-dark-charcoal rounded cursor-pointer group">
                                <input 
                                    type="checkbox" 
                                    checked={isAll}
                                    onChange={() => toggleLibrary('All')}
                                    className="w-4 h-4 rounded border-mid-grey bg-transparent text-electric-blue focus:ring-0 focus:ring-offset-0"
                                />
                                <span className={`ml-3 font-mono ${isAll ? 'text-white' : 'text-mid-grey group-hover:text-white'}`}>
                                    <HoverTranslationText text="All Libraries" translation="全部词库" />
                                </span>
                            </label>
                            
                            <div className="h-px bg-mid-charcoal my-1 opacity-50"></div>

                            {verificationFailed && (
                                <button type="button" className="p-2 text-yellow-400" onClick={() => setVerification(undefined)}>
                                    {isZh ? '部分词库校验失败，点击重试' : 'Some library checks failed. Retry'}
                                </button>
                            )}

                            {/* Installed Libraries - Use verified installedSet */}
                            {Array.from(installedSet).filter(l => l !== 'All').map(lib => {
                                const result = verifiedLibraries[lib];
                                const isDictionary = DICTIONARIES.some(d => d.tag === lib);
                                
                                return (
                                    <label key={lib} className="flex items-center p-2 hover:bg-dark-charcoal rounded cursor-pointer group">
                                        <input 
                                            type="checkbox" 
                                            checked={selectedLibraries.has(lib)}
                                            onChange={() => toggleLibrary(lib)}
                                            className={`w-4 h-4 rounded border-mid-grey bg-transparent text-electric-blue focus:ring-0 focus:ring-offset-0`}
                                        />
                                        <div className="ml-3 flex flex-col">
                                            <span className={`font-mono ${selectedLibraries.has(lib) ? 'text-white' : 'text-mid-grey group-hover:text-white'}`}>
                                                {getDisplayName(lib)}
                                            </span>
                                            {isDictionary && result && (
                                                <span className="text-xs text-mid-grey">
                                                    {result.userWordCount.toLocaleString()}/{result.sourceWordCount.toLocaleString()} {isZh ? '词' : 'words'} ({result.completionRate}%)
                                                </span>
                                            )}
                                        </div>
                                        {/* Show checkmark if complete */}
                                        {isDictionary && (
                                            <span className="ml-auto material-symbols-outlined text-sm text-green-400">check_circle</span>
                                        )}
                                    </label>
                                );
                            })}

                            {/* Incomplete Libraries - need re-download */}
                            {incompleteDictionaries.length > 0 && (
                                <>
                                    <div className="h-px bg-mid-charcoal my-1 opacity-50"></div>
                                    <div className="px-2 py-1 text-xs text-yellow-500 font-bold uppercase tracking-wider flex items-center gap-1">
                                        <span className="material-symbols-outlined text-sm">warning</span>
                                        <HoverTranslationText text="Incomplete - Needs Re-download" translation="词库不完整，需要重新下载" />
                                    </div>
                                    
                                    {incompleteDictionaries.map(dict => {
                                        const isLoading = downloadStatus[dict.tag] === 'loading';
                                        const result = verifiedLibraries[dict.tag];
                                        
                                        return (
                                            <div 
                                                key={dict.tag} 
                                                className="flex items-center justify-between p-2 hover:bg-dark-charcoal rounded group transition-colors select-none opacity-80 hover:opacity-100 border-l-2 border-yellow-500"
                                            >
                                                <div className="flex flex-col ml-7">
                                                    <span className="font-mono text-yellow-400 group-hover:text-yellow-300 transition-colors">
                                                        {getDisplayName(dict.tag)}
                                                    </span>
                                                    {result && (
                                                        <span className="text-xs text-mid-grey">
                                                            {isZh ? '仅' : 'Only'} {result.userWordCount}/{result.sourceWordCount} {isZh ? '词' : 'words'} ({result.completionRate}%)
                                                        </span>
                                                    )}
                                                </div>
                                                
                                                <button
                                                    onClick={(e) => handleImport(e, dict)}
                                                    disabled={isLoading}
                                                    className="ml-2 p-1 rounded hover:bg-yellow-500/20 text-yellow-400 hover:text-yellow-300 transition-colors group/btn"
                                                    title={isZh ? (isLoading ? '下载中…' : '重新下载以补全词库') : (isLoading ? 'Downloading…' : 'Download again to complete the library')}
                                                >
                                                    <span className={`material-symbols-outlined text-lg ${isLoading ? 'animate-spin' : ''}`}>
                                                        {isLoading ? 'refresh' : 'sync'}
                                                    </span>
                                                </button>
                                            </div>
                                        );
                                    })}
                                </>
                            )}

                            {/* Uninstalled Dictionaries */}
                            {uninstalledDictionaries.length > 0 && (
                                <>
                                    <div className="h-px bg-mid-charcoal my-1 opacity-50"></div>
                                    <div className="px-2 py-1 text-xs text-mid-grey font-bold uppercase tracking-wider"><HoverTranslationText text="Available for Download" translation="可下载" /></div>
                                    
                                    {uninstalledDictionaries.map(dict => {
                                        const isLoading = downloadStatus[dict.tag] === 'loading';
                                        
                                        return (
                                            <div 
                                                key={dict.tag} 
                                                className="flex items-center justify-between p-2 hover:bg-dark-charcoal rounded group transition-colors select-none opacity-60 hover:opacity-100"
                                            >
                                                <div className="flex items-center">
                                                    <div className="w-4 h-4 rounded border border-mid-grey bg-transparent opacity-50 mr-3"></div>
                                                    <span className="font-mono text-mid-grey group-hover:text-white transition-colors">
                                                        {getDisplayName(dict.tag)}
                                                    </span>
                                                </div>
                                                
                                                <button
                                                    onClick={(e) => handleImport(e, dict)}
                                                    disabled={isLoading}
                                                    className="ml-2 p-1 rounded hover:bg-electric-blue/20 text-mid-grey hover:text-electric-blue transition-colors group/btn"
                                                    title={isZh ? (isLoading ? '下载中…' : '下载词库') : (isLoading ? 'Downloading…' : 'Download library')}
                                                >
                                                    <span className={`material-symbols-outlined text-lg ${isLoading ? 'animate-spin' : ''}`}>
                                                        {isLoading ? 'refresh' : 'download'}
                                                    </span>
                                                </button>
                                            </div>
                                        );
                                    })}
                                </>
                            )}
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
};
