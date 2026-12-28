import React from 'react';
import { useLanguage } from '../../contexts/LanguageContext';
import { useT } from '../../hooks/useT';

interface AccountPanelHeaderProps {
  email?: string | null;
  username?: string | null;
  avatarUrl?: string | null;
  onClose: () => void;
  onEditProfile?: () => void;
}

export const AccountPanelHeader: React.FC<AccountPanelHeaderProps> = ({
  email,
  username,
  avatarUrl,
  onClose,
  onEditProfile,
}) => {
  const { isZh } = useLanguage();
  const t = useT();

  const displayName = username || email;

  return (
    <div className="px-7 py-6 border-b border-mid-charcoal flex justify-between items-center bg-light-charcoal/30">
      <div className="flex items-center gap-4">
        {/* Avatar */}
        <div className="relative group">
          <div className="w-14 h-14 rounded-2xl overflow-hidden border border-electric-blue/40 shadow-[0_0_15px_rgba(0,240,255,0.2)] bg-electric-blue/10 flex items-center justify-center">
            {avatarUrl ? (
              <img
                src={avatarUrl}
                alt={isZh ? '头像' : 'Avatar'}
                className="w-full h-full object-cover"
              />
            ) : (
              <span className="material-symbols-outlined text-electric-blue text-3xl">
                account_circle
              </span>
            )}
          </div>
          {/* Edit overlay */}
          {onEditProfile && (
            <button
              onClick={onEditProfile}
              className="absolute inset-0 rounded-2xl bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center"
              title={t.editProfile}
            >
              <span className="material-symbols-outlined text-white text-lg">edit</span>
            </button>
          )}
        </div>

        <div>
          <h2 className="text-white font-headline text-2xl tracking-widest">
            {isZh ? '个人信息' : 'My profile'}
          </h2>
          <div className="flex items-center gap-2">
            <p className="text-text-dark font-mono text-sm truncate max-w-[180px]">
              {displayName}
            </p>
            {onEditProfile && (
              <button
                onClick={onEditProfile}
                className="text-text-dark hover:text-electric-blue transition-colors"
                title={t.editProfile}
              >
                <span className="material-symbols-outlined text-sm">edit</span>
              </button>
            )}
          </div>
          {username && email && username !== email && (
            <p className="text-text-dark font-mono text-xs truncate max-w-[235px]" title={email}>{email}</p>
          )}
        </div>
      </div>

      <button type="button" onClick={onClose} aria-label={isZh ? '关闭个人面板' : 'Close profile'} className="text-text-dark hover:text-white transition-colors p-2">
        <span className="material-symbols-outlined" aria-hidden="true">close</span>
      </button>
    </div>
  );
};
