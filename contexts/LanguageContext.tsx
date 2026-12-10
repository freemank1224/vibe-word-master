import React, { createContext, useCallback, useContext, useLayoutEffect, useMemo, useState } from 'react';

export type Language = 'en' | 'zh';

interface LanguageContextType {
  language: Language;
  toggleLanguage: () => void;
  setLanguage: (lang: Language) => void;
  setPreviewLanguage: (lang: Language | null) => void;
  isZh: boolean;
}

const LanguageContext = createContext<LanguageContextType>({
  language: 'zh',
  toggleLanguage: () => {},
  setLanguage: () => {},
  setPreviewLanguage: () => {},
  isZh: true,
});

export const LanguageProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [preferredLanguage, updateLanguage] = useState<Language>(() => {
    try { return localStorage.getItem('vibe_language') === 'en' ? 'en' : 'zh'; }
    catch { return 'zh'; }
  });
  const [previewLanguage, setPreviewLanguage] = useState<Language | null>(null);
  const language = previewLanguage ?? preferredLanguage;

  useLayoutEffect(() => { document.documentElement.lang = language === 'zh' ? 'zh-CN' : 'en'; }, [language]);

  const setLanguage = useCallback((next: Language) => {
    setPreviewLanguage(null);
    updateLanguage(next);
    try { localStorage.setItem('vibe_language', next); } catch { /* Keep the current session usable. */ }
  }, []);

  const toggleLanguage = useCallback(() => setLanguage(language === 'en' ? 'zh' : 'en'), [language, setLanguage]);
  const value = useMemo(() => ({ language, toggleLanguage, setLanguage, setPreviewLanguage, isZh: language === 'zh' }),
    [language, setLanguage, toggleLanguage]);

  return (
    <LanguageContext.Provider value={value}>
      {children}
    </LanguageContext.Provider>
  );
};

export const useLanguage = () => useContext(LanguageContext);
