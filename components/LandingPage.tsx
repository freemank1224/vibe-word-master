import React, { useState, useEffect } from 'react';
import { DailyCompanion } from './DailyCompanion';
import { playCompanionSound } from '../utils/companionSound';
import { LargeWordInput } from './LargeWordInput';
import { Confetti } from './Confetti';
import { useLanguage } from '../contexts/LanguageContext';
import { translations } from '../i18n/translations';

interface LandingPageProps {
  onStart: () => void;
}

export const LandingPage: React.FC<LandingPageProps> = ({ onStart }) => {
  const { language: preferredLanguage, setLanguage: setPreferredLanguage } = useLanguage();
  const [language, setLanguage] = useState(preferredLanguage);
  const isZh = language === 'zh';
  const nextLanguage = isZh ? 'en' : 'zh';
  const t = translations[language];
  const [demoWord, setDemoWord] = useState('');
  const [demoStatus, setDemoStatus] = useState<'idle' | 'correct' | 'wrong'>('idle');
  const [showConfetti, setShowConfetti] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => setLanguage(nextLanguage), 5000);
    return () => window.clearTimeout(timer);
  }, [nextLanguage]);

  const switchLanguage = () => {
    setLanguage(nextLanguage);
    setPreferredLanguage(nextLanguage);
  };

  useEffect(() => {
    let mounted = true;
    let timeoutId: NodeJS.Timeout;

    const runSequence = async () => {
      if (!mounted) return;

      while (mounted) {
        // Reset
        setDemoWord('');
        setDemoStatus('idle');
        setShowConfetti(false);
        await new Promise(r => timeoutId = setTimeout(r, 1000));

        // Type "NICE"
        const word1 = "NICE";
        for (let i = 0; i <= word1.length; i++) {
          if (!mounted) return;
          setDemoWord(word1.slice(0, i));
          await new Promise(r => timeoutId = setTimeout(r, 200));
        }

        // Simulate Check - Correct
        await new Promise(r => timeoutId = setTimeout(r, 500));
        if (!mounted) return;
        setDemoStatus('correct');
        setShowConfetti(true);
        
        // Hold success state
        await new Promise(r => timeoutId = setTimeout(r, 2000));
        if (!mounted) return;
        setShowConfetti(false);
        setDemoWord('');
        setDemoStatus('idle');

        // Pause
        await new Promise(r => timeoutId = setTimeout(r, 800));

        // Type "FAIL"
        const word2 = "OOPS";
        for (let i = 0; i <= word2.length; i++) {
          if (!mounted) return;
          setDemoWord(word2.slice(0, i));
          await new Promise(r => timeoutId = setTimeout(r, 200));
        }

        // Simulate Check - Wrong
        await new Promise(r => timeoutId = setTimeout(r, 500));
        if (!mounted) return;
        setDemoStatus('wrong');
        
        // Hold wrong state
        await new Promise(r => timeoutId = setTimeout(r, 1500));
      }
    };

    runSequence();

    return () => {
      mounted = false;
      clearTimeout(timeoutId);
    };
  }, []);

  return (
    <div lang={isZh ? 'zh-CN' : 'en'} className="min-h-screen bg-charcoal font-body text-white flex flex-col items-center justify-center relative overflow-hidden">
        <style>{`
          @keyframes breathe {
            0%, 100% { opacity: 0.3; transform: scale(1); }
            50% { opacity: 0.5; transform: scale(1.2); }
          }
          @keyframes rotate-bg {
            0% { transform: translate(-50%, -50%) rotate(0deg); }
            100% { transform: translate(-50%, -50%) rotate(360deg); }
          }
          .animate-breathe {
            animation: breathe 8s ease-in-out infinite;
          }
          .animate-rotate-bg {
            animation: rotate-bg 30s linear infinite;
          }
        `}</style>

        {/* Background Decorations - Rotating Container */}
        <div className="absolute top-1/2 left-1/2 w-[150vw] h-[150vw] md:w-[120vmax] md:h-[120vmax] pointer-events-none animate-rotate-bg z-0">
            {/* Purple Blob - Top Left */}
            <div className="absolute top-[5%] left-[5%] w-[45%] h-[45%] bg-electric-purple/40 blur-[150px] rounded-full animate-breathe" />
            
            {/* Blue Blob - Bottom Right */}
            <div className="absolute bottom-[5%] right-[5%] w-[45%] h-[45%] bg-electric-blue/40 blur-[150px] rounded-full animate-breathe" style={{ animationDelay: '-4s' }} />
        </div>

        <div className="w-full max-w-5xl px-6 relative z-10 grid grid-cols-1 md:grid-cols-2 gap-12 items-center">
            
            {/* Left Content */}
            <div className="space-y-8 text-center md:text-left">
                <div className="inline-block px-4 py-1.5 rounded-full border border-electric-blue/30 bg-electric-blue/10 text-electric-blue font-mono text-sm tracking-wider mb-2 animate-pulse">
                  {t.vocabMonsterTag}
                </div>
                
                <h1 className="font-headline text-6xl md:text-8xl tracking-wide leading-none bg-gradient-to-br from-white via-gray-200 to-gray-500 bg-clip-text text-transparent drop-shadow-lg">
                  {t.buildUp} <br/>
                  <span className="text-electric-blue drop-shadow-[0_0_15px_rgba(0,240,255,0.5)]">{t.levelUp}</span>
                </h1>
                
                <p className="font-body text-gray-400 text-lg md:text-xl max-w-md mx-auto md:mx-0 leading-relaxed">
                  {t.landingDesc}
                </p>

                <div>
                  <div className="flex items-center justify-center gap-4 md:justify-start">
                    <button data-ui-sound="off"
                        onClick={() => { playCompanionSound('hello'); onStart(); }}
                        className="group relative px-8 py-4 bg-gradient-to-r from-electric-blue to-electric-purple rounded-xl font-headline text-2xl tracking-widest text-white shadow-[0_0_20px_rgba(0,240,255,0.3)] hover:shadow-[0_0_40px_rgba(187,0,255,0.5)] transition-all duration-300 transform hover:scale-105 active:scale-95"
                    >
                        <span className="relative z-10 flex items-center gap-3">
                          {t.startNow}
                            <span className="material-symbols-outlined text-3xl group-hover:translate-x-1 transition-transform" aria-hidden="true">arrow_forward</span>
                        </span>
                        <div className="absolute inset-0 bg-white/20 rounded-xl opacity-0 group-hover:opacity-100 transition-opacity duration-300" />
                    </button>
                  </div>
                    <p className="mt-1 text-sm text-gray-500 font-mono">
                      {t.createAccountPrompt}
                    </p>
                </div>
            </div>

            {/* Right Content - Visual Demo */}
            <div className="relative">
                {/* Mock Phone/App Interface */}
                <div className="relative bg-light-charcoal/80 backdrop-blur-xl border border-white/10 rounded-3xl p-6 md:p-8 shadow-2xl transform rotate-[-2deg] hover:rotate-0 transition-transform duration-500">
                    <div className="mb-6 flex justify-between items-center opacity-50">
                        <button
                          type="button"
                          onClick={switchLanguage}
                          className="w-12 h-12 rounded-full bg-mid-charcoal hover:bg-electric-blue/30 hover:border hover:border-electric-blue/60 transition-all duration-300 font-headline text-xl text-electric-blue hover:text-white flex items-center justify-center cursor-pointer select-none"
                          title={isZh ? '切换到英文' : 'Switch to Chinese'}
                          aria-label={isZh ? '切换到英文' : 'Switch to Chinese'}
                        >
                          {isZh ? '中文' : 'EN'}
                        </button>
                    </div>
                    <DailyCompanion pose="welcome" size={144} className="landing-monster absolute -top-16 right-2 drop-shadow-lg" />

                    <div className="space-y-6">
                        <div className="text-center space-y-2">
                          <div className="text-electric-blue font-mono text-sm">{t.challengeMode}</div>
                          <h2 className="font-headline text-3xl text-white">{t.typeTheWord}</h2>
                        </div>

                        <div inert className="pointer-events-none flex justify-center w-full overflow-hidden">
                             {/* Container to constrain width */}
                             <div className="w-full md:[&_input]:!text-[7rem]">
                                <LargeWordInput 
                                    autoFocus={false}
                                    manageFocus={false}
                                    value={demoWord}
                                    onChange={() => {}}
                                    status={demoStatus}
                                    maxWidth="100%"
                                    placeholder={isZh ? '输入' : 'TYPE'}
                                />
                             </div>
                        </div>

                        <div className="flex justify-center gap-2 pt-4">
                             <div className={`h-2 w-2 rounded-full transition-colors duration-300 ${demoStatus === 'correct' ? 'bg-electric-green' : 'bg-mid-charcoal'}`} />
                             <div className={`h-2 w-2 rounded-full transition-colors duration-300 ${demoStatus === 'wrong' ? 'bg-red-500' : 'bg-mid-charcoal'}`} />
                        </div>
                    </div>

                     {/* Confetti Overlay for Demo */}
                    {showConfetti && (
                        <div className="absolute inset-0 overflow-hidden rounded-3xl pointer-events-none z-30">
                            <Confetti showParticles={true} variant="blue" />
                        </div>
                    )}
                </div>
                
                {/* Decorative Elements around phone */}
                <div className="absolute -bottom-12 -left-12 text-electric-purple/20 font-headline text-9xl -z-10 select-none">
                    
                </div>
            </div>
        </div>

        {/* Footer */}
        <div className="absolute bottom-6 w-full text-center text-white/20 font-mono text-xs">
            {isZh ? '© 2026 单词萌兽。保留所有权利。' : '© 2026 VOCAB MONSTER INC. ALL RIGHTS RESERVED.'}
        </div>
    </div>
  );
};
