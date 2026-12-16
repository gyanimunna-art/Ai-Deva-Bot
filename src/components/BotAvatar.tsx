import { Compass } from 'lucide-react';
import { useState } from 'react';

const BOT_AVATAR_URL = '/src/assets/images/predictor_bot_avatar_1797328168702.jpg';

interface BotAvatarProps {
  name: string;
  size?: 'sm' | 'md' | 'lg';
}

export function BotAvatar({ name, size = 'md' }: BotAvatarProps) {
  const [failed, setFailed] = useState(false);

  const dims =
    size === 'sm' ? 'w-8 h-8' : size === 'lg' ? 'w-12 h-12' : 'w-10 h-10';

  if (failed) {
    return (
      <div
        className={`${dims} shrink-0 rounded-full bg-gradient-to-br from-[#0284C7] to-[#0F172A] text-white flex items-center justify-center border border-slate-200`}
        aria-label={name}
      >
        <Compass className="w-5 h-5" />
      </div>
    );
  }

  return (
    <img
      src={BOT_AVATAR_URL}
      alt={`${name} Telegram bot avatar`}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={`${dims} shrink-0 rounded-full object-cover border border-slate-200`}
    />
  );
}
