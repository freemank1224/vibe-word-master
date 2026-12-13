import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { WordMeaningOption } from '../types';
import { useLanguage } from '../contexts/LanguageContext';
import { normalizeChineseMeaning } from '../utils/chineseMeaning';
import { chineseWordMeaning } from '../utils/wordMeaningLocale';
import { playCompanionSound, playInteractionSound } from '../utils/companionSound';
import { DailyCompanion } from './DailyCompanion';
import { FamilySummary } from './FamilySummary';
import './MeaningFlipCard.css';

interface MeaningFlipCardProps {
  front: React.ReactNode;
  wordText?: string;
  meaning?: string | null;
  definitionEn?: string | null;
  meaningOptions?: WordMeaningOption[] | null;
  selectedMeaningKey?: string | null;
  className?: string;
  frontClassName?: string;
  backClassName?: string;
  disabled?: boolean;
}

const faceStyle: React.CSSProperties = {
  backfaceVisibility: 'hidden',
  WebkitBackfaceVisibility: 'hidden',
};

const meaningPreviewStyle: React.CSSProperties = {
  display: '-webkit-box',
  WebkitBoxOrient: 'vertical',
  WebkitLineClamp: 2,
  overflow: 'hidden',
};

// Flipped cards retain their meanings. Only the card most recently opened has a reader.
let dismissActiveReader: (() => void) | undefined;

export const MeaningFlipCard: React.FC<MeaningFlipCardProps> = ({
  front,
  wordText,
  meaning,
  definitionEn,
  meaningOptions,
  selectedMeaningKey,
  className = '',
  frontClassName = '',
  backClassName = '',
  disabled = false,
}) => {
  const { isZh } = useLanguage();
  const [isFlipped, setIsFlipped] = useState(false);
  const [showCardReader, setShowCardReader] = useState(false);
  const [isMeaningOverlayOpen, setIsMeaningOverlayOpen] = useState(false);
  const [overlayStyle, setOverlayStyle] = useState<React.CSSProperties>({ opacity: 0 });
  const cardRef = useRef<HTMLDivElement | null>(null);
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const overlayCloseTimerRef = useRef<number | null>(null);
  const normalizedMeaningOptions = (meaningOptions || []).filter(option => !!normalizeChineseMeaning(option?.meaningZh));
  const displayMeaning = chineseWordMeaning({ definition_cn: meaning || null, meaning_options: meaningOptions, selected_meaning_key: selectedMeaningKey })
    || (!selectedMeaningKey ? normalizeChineseMeaning(normalizedMeaningOptions[0]?.meaningZh) : undefined)
    || (isZh ? '暂无中文释义，请在批次中编辑' : 'No Chinese meaning yet. Edit the session to add one.');

  const clearOverlayCloseTimer = () => {
    if (overlayCloseTimerRef.current !== null) {
      window.clearTimeout(overlayCloseTimerRef.current);
      overlayCloseTimerRef.current = null;
    }
  };

  const dismissReader = useCallback(() => {
    setShowCardReader(false);
    setIsMeaningOverlayOpen(false);
  }, []);

  const claimReader = () => {
    if (dismissActiveReader !== dismissReader) dismissActiveReader?.();
    dismissActiveReader = dismissReader;
  };

  const openMeaningOverlay = () => {
    if (disabled || !isFlipped || normalizedMeaningOptions.length === 0) return;
    clearOverlayCloseTimer();
    claimReader();
    setShowCardReader(true);
    setIsMeaningOverlayOpen(true);
  };

  const closeMeaningOverlay = () => {
    clearOverlayCloseTimer();
    setIsMeaningOverlayOpen(false);
  };

  const scheduleMeaningOverlayClose = () => {
    clearOverlayCloseTimer();
    overlayCloseTimerRef.current = window.setTimeout(() => {
      setIsMeaningOverlayOpen(false);
      overlayCloseTimerRef.current = null;
    }, 180);
  };

  useEffect(() => {
    return () => {
      clearOverlayCloseTimer();
      if (dismissActiveReader === dismissReader) dismissActiveReader = undefined;
    };
  }, [dismissReader]);

  useLayoutEffect(() => {
    if (!isMeaningOverlayOpen || !cardRef.current || !overlayRef.current) return;

    const updatePosition = (event?: Event) => {
      if (event?.target === listRef.current) return;
      if (!cardRef.current || !overlayRef.current) return;
      const cardRect = cardRef.current.getBoundingClientRect();
      const overlayRect = overlayRef.current.getBoundingClientRect();
      const viewportWidth = window.innerWidth;
      const viewportHeight = window.innerHeight;
      const gap = 12;

      if (cardRect.bottom <= 0 || cardRect.top >= viewportHeight) {
        setIsMeaningOverlayOpen(false);
        return;
      }

      const roomBelow = viewportHeight - cardRect.bottom - 2 * gap;
      const roomAbove = cardRect.top - 2 * gap;
      const below = roomBelow >= 420 || roomBelow >= roomAbove;
      setOverlayStyle({
        left: Math.max(gap, Math.min(cardRect.left, viewportWidth - overlayRect.width - gap)),
        top: below ? cardRect.bottom + gap : undefined,
        bottom: below ? undefined : viewportHeight - cardRect.top + gap,
        maxHeight: Math.min(420, below ? roomBelow : roomAbove),
        opacity: 1,
      });
    };

    updatePosition();
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);

    return () => {
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [isMeaningOverlayOpen]);

  const toggleFlip = () => {
    if (disabled) return;
    playCompanionSound('page');
    closeMeaningOverlay();
    if (!isFlipped) claimReader();
    setShowCardReader(!isFlipped);
    setIsFlipped(prev => !prev);
  };

  return (
    <div
      data-ui-sound="off"
      ref={cardRef}
      role="button"
      tabIndex={disabled ? -1 : 0}
      aria-pressed={isFlipped}
      onClick={toggleFlip}
      onMouseEnter={isMeaningOverlayOpen ? clearOverlayCloseTimer : undefined}
      onMouseLeave={isMeaningOverlayOpen ? scheduleMeaningOverlayClose : undefined}
      onKeyDown={(event) => {
        if (disabled) return;
        if (event.key === 'Escape' && isMeaningOverlayOpen) {
          event.stopPropagation();
          playInteractionSound('press');
          closeMeaningOverlay();
          return;
        }
        if (event.target !== event.currentTarget) return;
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          toggleFlip();
        }
      }}
      className={`relative cursor-pointer rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-electric-blue [perspective:1200px] ${disabled ? 'cursor-default' : ''} ${className}`.trim()}
    >
      <div
        className="absolute inset-0 transition-transform duration-500 motion-reduce:transition-none"
        style={{
          transformStyle: 'preserve-3d',
          transform: isFlipped ? 'rotateY(180deg)' : 'rotateY(0deg)',
        }}
      >
        <div inert={isFlipped} className={`absolute inset-0 ${frontClassName}`.trim()} style={faceStyle}>
          {front}
        </div>
        <div
          inert={!isFlipped}
          className={`absolute inset-0 ${backClassName}`.trim()}
          style={{
            ...faceStyle,
            transform: 'rotateY(180deg)',
          }}
        >
          <div className={showCardReader ? 'meaning-card-with-reader' : undefined}>
            <p className="text-[10px] font-mono uppercase leading-tight tracking-[0.1em] text-slate-400">{isZh ? '中文释义' : 'Chinese meaning'}</p>
            <button
              type="button"
              aria-expanded={normalizedMeaningOptions.length ? isMeaningOverlayOpen : undefined}
              onClick={(event) => {
                event.stopPropagation();
                openMeaningOverlay();
              }}
              onMouseEnter={openMeaningOverlay}
              onFocus={openMeaningOverlay}
              onBlur={scheduleMeaningOverlayClose}
              onKeyDown={event => {
                const list = listRef.current;
                if (!list || list.scrollHeight <= list.clientHeight) return;
                const distance = { ArrowDown: 40, ArrowUp: -40, PageDown: list.clientHeight, PageUp: -list.clientHeight }[event.key];
                if (distance) {
                  event.preventDefault();
                  list.scrollBy(0, distance);
                }
              }}
              className="mt-1.5 block w-full cursor-help overflow-hidden rounded-lg text-left outline-none focus-visible:ring-2 focus-visible:ring-electric-blue"
            >
              <p
                className="text-sm leading-5 text-white sm:text-base sm:leading-5"
                style={meaningPreviewStyle}
              >
                {displayMeaning}
              </p>
            </button>
            {showCardReader && !isMeaningOverlayOpen && <DailyCompanion className="meaning-card-reader" pose="read" size={80} />}
          </div>
        </div>
      </div>
      {isMeaningOverlayOpen && typeof document !== 'undefined' && createPortal(
        <div
          ref={overlayRef}
          style={overlayStyle}
          onMouseEnter={openMeaningOverlay}
          onMouseLeave={scheduleMeaningOverlayClose}
          onMouseDown={(event) => event.stopPropagation()}
          onClick={(event) => event.stopPropagation()}
          className="meaning-options-popover"
        >
          <p className="meaning-options-heading font-mono text-xs uppercase tracking-[0.18em] text-electric-blue">{isZh ? '全部常见释义' : 'Common meanings'}</p>
          <DailyCompanion className="meaning-options-reader" pose="read" size={132} />
          <div ref={listRef} className="min-h-0 overflow-y-auto overscroll-contain space-y-2.5">
            {normalizedMeaningOptions.map((option) => {
              const isSelected = option.key === selectedMeaningKey || (!selectedMeaningKey && option.meaningZh === displayMeaning);
              return (
                <div
                  key={option.key}
                  className={`rounded-xl border px-3 py-2 ${isSelected ? 'border-amber-300/45 bg-amber-300/10' : 'border-white/6 bg-white/[0.03]'}`}
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`rounded-full px-2 py-0.5 font-mono text-[10px] uppercase tracking-[0.2em] ${isSelected ? 'bg-amber-300/15 text-amber-200' : 'bg-electric-blue/10 text-electric-blue'}`}>
                      {option.partOfSpeech || (isZh ? '未标注词性' : 'Part of speech unavailable')}
                    </span>
                    {isSelected && <span className="font-mono text-[10px] uppercase tracking-[0.18em] text-amber-200">{isZh ? '当前记录' : 'Selected meaning'}</span>}
                  </div>
                  <p className="mt-2 break-words text-sm leading-relaxed text-white">{option.meaningZh}</p>
                  {option.definitionEn && !/\p{Script=Han}/u.test(option.definitionEn)
                    && (!wordText || option.definitionEn.trim().toLowerCase() !== wordText.trim().toLowerCase()) && (
                    <p className="mt-1 break-words text-xs leading-relaxed text-gray-400">{option.definitionEn}</p>
                  )}
                  {wordText && option.wordFamily && <FamilySummary text={wordText} meaning={option} compact />}
                </div>
              );
            })}
          </div>
        </div>,
        document.body
      )}
    </div>
  );
};
