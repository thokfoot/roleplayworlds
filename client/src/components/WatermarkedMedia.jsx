import { useMemo } from 'react';
import { Flag } from 'lucide-react';
import { resolveMediaUrl } from '../api';
import { useI18n } from '../i18n/I18nProvider.jsx';

/**
 * Section 13: Creator media with dynamic per-viewer opaque watermark + disabled download.
 * Note: Disabling downloads discourages casual saving but cannot prevent OS screenshots.
 */
export function WatermarkedMedia({ media, viewerCode, roomId, onReport }) {
  const { t, formatTime } = useI18n();
  const stamp = useMemo(() => formatTime(new Date()), [formatTime]);
  if (!media || !media.url) return null;

  const watermarkLabel = `${viewerCode || t('media.guest')} • ${stamp}`;
  const src = resolveMediaUrl(media.url);

  return (
    <div
      className="relative overflow-hidden rounded-xl border border-white/10 bg-black/70 select-none"
      onContextMenu={(e) => e.preventDefault()}
    >
      {media.media_type === 'audio' ? (
        <audio
          src={src}
          controls
          controlsList="nodownload noplaybackrate"
          onContextMenu={(e) => e.preventDefault()}
          className="w-full px-2 py-2"
        />
      ) : media.media_type === 'video' ? (
        <video
          src={src}
          controls
          controlsList="nodownload noplaybackrate"
          disablePictureInPicture
          onContextMenu={(e) => e.preventDefault()}
          className="max-h-64 w-full object-contain"
        />
      ) : (
        <img
          src={src}
          alt={t('media.storyMedia')}
          draggable={false}
          onContextMenu={(e) => e.preventDefault()}
          className="max-h-64 w-full object-contain pointer-events-none"
        />
      )}

      {/* Repeated faint diagonal watermark with opaque public viewer_code */}
      {media.media_type !== 'audio' ? (
      <div className="pointer-events-none absolute inset-0 flex flex-wrap items-center justify-around overflow-hidden opacity-25 -rotate-12">
        {Array.from({ length: 6 }).map((_, idx) => (
          <span key={idx} className="px-3 py-2 font-mono text-[10px] font-semibold tracking-wider text-white drop-shadow">
            {watermarkLabel}
          </span>
        ))}
      </div>
      ) : null}

      {onReport && (
        <button
          type="button"
          onClick={() =>
            onReport({
              entityType: 'media',
              entityId: media.id,
              roomId,
              label: `${t('media.labelPrefix')} #${media.id}`
            })
          }
          className="absolute right-2 top-2 flex items-center gap-1 rounded-full bg-black/70 px-2.5 py-1 text-[10px] text-rose-300 hover:bg-rose-600 hover:text-white"
        >
          <Flag className="h-3 w-3" /> {t('safety.report')}
        </button>
      )}
    </div>
  );
}
