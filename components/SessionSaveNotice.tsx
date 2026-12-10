import { useLanguage } from '../contexts/LanguageContext';

export type SessionSaveOutcome = 'cloud' | 'local' | 'failed';

const copy = {
  cloud: {
    title: { en: 'Session saved to the cloud.', zh: '本批次已保存到云端。' },
    icon: 'cloud_done',
    tone: 'border-electric-green/60 text-electric-green',
  },
  local: {
    title: { en: 'Saved on this device', zh: '已保存到本机' },
    detail: { en: 'Cloud sync will retry when you reconnect.', zh: '云端暂不可用，重连后会自动同步。' },
    icon: 'cloud_off',
    tone: 'border-amber-400/60 text-amber-300',
  },
  failed: {
    title: { en: 'Session could not be saved', zh: '本批次保存失败' },
    detail: { en: 'Keep this page open. Check your connection or device storage, then retry.', zh: '请保留本页，检查网络或设备存储后重试。' },
    icon: 'error',
    tone: 'border-red-400/60 text-red-300',
  },
} satisfies Record<SessionSaveOutcome, {
  title: { en: string; zh: string };
  detail?: { en: string; zh: string };
  icon: string;
  tone: string;
}>;

export function SessionSaveNotice({ outcome }: { outcome: SessionSaveOutcome }) {
  const { isZh } = useLanguage();
  const locale = isZh ? 'zh' : 'en';
  const notice = copy[outcome];

  return (
    <div className="pointer-events-none fixed inset-0 z-[200] grid place-items-center bg-black/40 p-5">
      <div
        role={outcome === 'failed' ? 'alert' : 'status'}
        aria-atomic="true"
        className={`flex w-fit max-w-sm items-center gap-4 rounded-2xl border-2 bg-dark-charcoal px-6 py-4 shadow-2xl motion-safe:animate-in motion-safe:zoom-in-95 motion-safe:duration-200 ${notice.tone}`}
      >
        <span aria-hidden="true" className="material-symbols-outlined">{notice.icon}</span>
        <div>
          <p className="text-base font-semibold text-white">{notice.title[locale]}</p>
          {'detail' in notice && <p className="mt-1 text-sm leading-relaxed text-text-light">{notice.detail[locale]}</p>}
        </div>
      </div>
    </div>
  );
}
