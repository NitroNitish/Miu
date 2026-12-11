const RAW_MEDIA_FILENAME_REGEX = /\.(jpe?g|png|webp|gif|heic|mp4|mov|webm|m4v|3gp|avi|mkv|ogv)$/i;
const VIDEO_EXT_REGEX = /\.(mp4|mov|webm|m4v|3gp|avi|mkv|ogv)(\?|$)/i;

const MIME_TO_EXTENSION: Record<string, string> = {
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
  'video/webm': 'webm',
  'video/x-m4v': 'm4v',
  'video/x-matroska': 'mkv',
  'video/3gpp': '3gp',
  'video/x-msvideo': 'avi',
  'video/ogg': 'ogv',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/heic': 'heic',
  'audio/webm': 'webm',
  'audio/mp4': 'm4a',
  'audio/mpeg': 'mp3',
  'audio/ogg': 'ogg',
};

const EXTENSION_TO_MIME: Record<string, string> = {
  mp4: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  m4v: 'video/x-m4v',
  mkv: 'video/x-matroska',
  '3gp': 'video/3gpp',
  avi: 'video/x-msvideo',
  ogv: 'video/ogg',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  heic: 'image/heic',
  m4a: 'audio/mp4',
  mp3: 'audio/mpeg',
  ogg: 'audio/ogg',
};

/** Returns true when a File is a video based on MIME type or container extension. */
export const isVideoFile = (file: File): boolean =>
  file.type.startsWith('video') || /\.(mp4|mov|webm|m4v|3gp|avi|mkv|ogv)$/i.test(file.name);

/** Returns true when a media URL or message type represents a video asset. */
export const isVideoUrl = (url: string, explicitType?: string): boolean =>
  explicitType === 'video' || url.startsWith('data:video') || VIDEO_EXT_REGEX.test(url);

/** Returns true when caption text is just an unedited device filename. */
export const isRawMediaFilename = (text?: string | null): boolean =>
  Boolean(text && RAW_MEDIA_FILENAME_REGEX.test(text.trim()));

/** Resolves accurate storage file extension and Content-Type so raw video uploads keep original quality and stream properly. */
export const resolveStorageUploadMeta = (
  file: File | Blob
): { ext: string; contentType: string | undefined } => {
  const normalizedMime = file.type ? file.type.split(';')[0].trim().toLowerCase() : '';
  const nameExt =
    file instanceof File && file.name.includes('.')
      ? file.name.split('.').pop()?.trim().toLowerCase()
      : undefined;

  const mappedExt = normalizedMime ? MIME_TO_EXTENSION[normalizedMime] : undefined;
  const fallbackMimeSub = normalizedMime.includes('/') ? normalizedMime.split('/')[1] : undefined;
  const ext = mappedExt || nameExt || fallbackMimeSub || 'bin';
  const contentType = normalizedMime || (nameExt ? EXTENSION_TO_MIME[nameExt] : undefined);

  return { ext, contentType };
};

/** Infers the file extension for downloading media in its original container format. */
export const getDownloadExtension = (url: string, isVideo: boolean): string => {
  const dataMatch = /^data:(?:video|image)\/([a-z0-9+.-]+);/i.exec(url);
  if (dataMatch?.[1]) {
    const raw = dataMatch[1].toLowerCase();
    if (raw === 'quicktime') return 'mov';
    if (raw === 'jpeg') return 'jpg';
    return raw;
  }
  const cleanUrl = url.split('?')[0].split('#')[0];
  const extMatch = /\.([a-z0-9]{2,5})$/i.exec(cleanUrl);
  if (extMatch?.[1]) return extMatch[1].toLowerCase();
  return isVideo ? 'mp4' : 'jpg';
};

/** Reads video duration in whole seconds using browser metadata without re-encoding frames. */
export const extractVideoDuration = (file: File): Promise<number | undefined> => {
  return new Promise((resolve) => {
    const objectUrl = URL.createObjectURL(file);
    const video = document.createElement('video');
    video.preload = 'metadata';

    const cleanup = (result?: number) => {
      clearTimeout(timeoutId);
      video.onloadedmetadata = null;
      video.onerror = null;
      URL.revokeObjectURL(objectUrl);
      resolve(result);
    };

    const timeoutId = setTimeout(() => cleanup(undefined), 3000);

    video.onloadedmetadata = () => {
      const dur =
        Number.isFinite(video.duration) && video.duration > 0
          ? Math.round(video.duration)
          : undefined;
      cleanup(dur);
    };
    video.onerror = () => cleanup(undefined);
    video.src = objectUrl;
  });
};

/**
 * Uploads raw original video bytes directly without client-side compression or bitrate loss.
 * Falls back to lossless inline Data URL only for <= 4.5 MB clips when cloud storage is unavailable.
 */
export const uploadOriginalVideo = async (
  file: File,
  uploadMediaFile: (file: File | Blob, bucket?: 'chat-media' | 'voice-messages') => Promise<string | null>
): Promise<{ url: string | null; duration?: number; error?: string }> => {
  const duration = await extractVideoDuration(file);
  let finalUrl: string | null = null;

  try {
    finalUrl = await uploadMediaFile(file, 'chat-media');
  } catch {
    finalUrl = null;
  }

  if (finalUrl) {
    return { url: finalUrl, duration };
  }

  const maxInlineBytes = 4.5 * 1024 * 1024;
  if (file.size <= maxInlineBytes) {
    const dataUrl = await new Promise<string | null>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(file);
    });
    return { url: dataUrl, duration };
  }

  return {
    url: null,
    duration,
    error: 'Video exceeds 4.5 MB inline limit and cloud storage upload failed. Configure the chat-media bucket to send large original-quality videos.',
  };
};
