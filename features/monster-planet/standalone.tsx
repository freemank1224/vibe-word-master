import { useLayoutEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { Language } from '../../contexts/LanguageContext';
import { offlinePlanetProfile } from './planetSessionStore';
import { usePlanetSession } from './usePlanetSession';
import { InteractionSounds } from '../../components/InteractionSounds';
import { PlanetDetail } from './PlanetDetail';
declare const __PLANET_WEEKDAY_PORTRAITS__: readonly string[];

const languageKey = 'monster-planet.language';
function initialLanguage(): Language {
  const url = new URL(window.location.href);
  const values = [new URLSearchParams(url.hash.slice(1)).get('lang'), url.searchParams.get('lang')];
  const explicit = values.find(language => language === 'zh' || language === 'en');
  if (explicit) return explicit;
  try { return localStorage.getItem(languageKey) === 'en' ? 'en' : 'zh'; }
  catch { return 'zh'; }
}

function StandalonePlanet() {
  const planet = usePlanetSession(offlinePlanetProfile);
  const [language, setLanguage] = useState(initialLanguage);
  const isZh = language === 'zh';
  useLayoutEffect(() => {
    document.documentElement.lang = isZh ? 'zh-CN' : 'en';
    document.title = isZh ? 'Monster Planet · 点亮地球' : 'Monster Planet · Light up the world';
  }, [isZh]);
  function changeLanguage(next: Language) {
    setLanguage(next);
    try { localStorage.setItem(languageKey, next); } catch { /* The current window still updates. */ }
    const url = new URL(window.location.href);
    if (url.protocol === 'file:') {
      // Chromium permits same-document fragment changes for local files.
      const fragment = new URLSearchParams(url.hash.slice(1));
      fragment.set('lang', next);
      url.hash = fragment.toString();
    } else {
      const fragment = new URLSearchParams(url.hash.slice(1));
      if (fragment.has('lang')) { fragment.delete('lang'); url.hash = fragment.toString(); }
      url.searchParams.set('lang', next);
    }
    try { history.replaceState(history.state, '', url); } catch { /* Storage retains the preference. */ }
  }
  const weekdayPortraits = typeof __PLANET_WEEKDAY_PORTRAITS__ === 'undefined' ? undefined : __PLANET_WEEKDAY_PORTRAITS__;
  return <><InteractionSounds /><PlanetDetail isZh={isZh} onLanguageChange={changeLanguage} planet={planet} weekdayPortraits={weekdayPortraits} /></>;
}

const mount = document.getElementById('planet-preview');
if (mount) createRoot(mount).render(<StandalonePlanet />);
