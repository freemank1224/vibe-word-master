
import React, { useEffect, useLayoutEffect, useState } from 'react';
import ReactDOM from 'react-dom/client';
import { clearDialogueSettings } from './features/dialogue/clearSettings';
import { LandingPage } from './components/LandingPage';
import { createLazyFeature } from './components/LazyFeature';
import { supabase, isSupabaseConfigured } from './lib/supabaseClient';
import { InteractionSounds } from './components/InteractionSounds';
import { LanguageProvider, useLanguage } from './contexts/LanguageContext';
import { prepareIconFont, revealApplication } from './services/startup';
import './styles/global.css';

// Recovery hashes may be consumed by the auth client before the app chunk arrives.
const entryHash = window.location.hash;
const search = new URLSearchParams(window.location.search);
const directEntry = !isSupabaseConfigured || entryHash.includes('type=recovery')
  || Boolean(search.get('code') && search.get('state'));
const App = createLazyFeature(() => import('./App'), '学习页面', false, true);

function Entry() {
  const { isZh } = useLanguage();
  useEffect(() => { document.title = isZh ? '单词萌兽' : 'Vocab Monster'; }, [isZh]);
  const [active, setActive] = useState(directEntry);
  const [started, setStarted] = useState(false);
  useEffect(() => {
    if (active || started) return;
    // INITIAL_SESSION covers returning users. Stop listening as soon as App
    // takes over session changes, including future sign-outs and account swaps.
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      if (session) setActive(true);
      else clearDialogueSettings();
    });
    return () => subscription.unsubscribe();
  }, [active, started]);

  if (active || started) return <App skipLanding={started} entryHash={entryHash} />;
  return <LandingPage onStart={() => {
    // Fetch login in parallel with the main app on the first interaction.
    void import('./components/Auth').catch(() => { /* The feature boundary handles retry. */ });
    setStarted(true);
  }} />;
}

function StartupReady() {
  useLayoutEffect(() => { revealApplication(document); }, []);
  return null;
}

prepareIconFont(document);

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error("Could not find root element to mount to");
}

const root = ReactDOM.createRoot(rootElement);
root.render(
  <React.StrictMode>
    <LanguageProvider>
      <InteractionSounds />
      <Entry />
      <StartupReady />
    </LanguageProvider>
  </React.StrictMode>
);
