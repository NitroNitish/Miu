/**
 * Client-side image compressor for Miu
 * Resizes large smartphone photos to max 1400px and 0.82 JPEG quality.
 * Reduces 5MB-15MB photos down to ~120KB-200KB for instant transmission.
 */

export async function compressImage(
  file: File,
  maxDimension = 1400,
  quality = 0.82
): Promise<{ blob: Blob; dataUrl: string }> {
  // If it's a GIF or SVG, don't rasterize on canvas
  if (file.type === 'image/gif' || file.type === 'image/svg+xml') {
    const dataUrl = await fileToDataUrl(file);
    return { blob: file, dataUrl };
  }

  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      const img = new Image();
      img.onload = () => {
        let { width, height } = img;

        if (width > maxDimension || height > maxDimension) {
          if (width > height) {
            height = Math.round((height * maxDimension) / width);
            width = maxDimension;
          } else {
            width = Math.round((width * maxDimension) / height);
            height = maxDimension;
          }
        }

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          const fallbackUrl = (e.target?.result as string) || '';
          resolve({ blob: file, dataUrl: fallbackUrl });
          return;
        }

        ctx.drawImage(img, 0, 0, width, height);
        const dataUrl = canvas.toDataURL('image/jpeg', quality);
        canvas.toBlob(
          (blob) => {
            resolve({ blob: blob || file, dataUrl });
          },
          'image/jpeg',
          quality
        );
      };

      img.onerror = () => {
        const fallbackUrl = (e.target?.result as string) || '';
        resolve({ blob: file, dataUrl: fallbackUrl });
      };

      img.src = (e.target?.result as string) || '';
    };

    reader.onerror = () => {
      resolve({ blob: file, dataUrl: '' });
    };

    reader.readAsDataURL(file);
  });
}

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve((reader.result as string) || '');
    reader.onerror = () => resolve('');
    reader.readAsDataURL(file);
  });
}
