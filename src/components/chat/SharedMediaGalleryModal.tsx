import React, { useState, useEffect, useRef, useCallback } from 'react';
import { ArrowLeft, Image as ImageIcon, Play, Loader2 } from 'lucide-react';
import { MediaItem } from '../../types';
import { useChat } from '../../context/ChatContext';
import { MediaViewer } from './MediaViewer';
import { isVideoUrl } from '../../utils/mediaUpload';

interface SharedMediaGalleryModalProps {
  isOpen: boolean;
  onClose: () => void;
  onShowToast: (msg: string) => void;
  isMonthsaryTheme?: boolean;
}

const GALLERY_PAGE_SIZE = 24;

export const SharedMediaGalleryModal: React.FC<SharedMediaGalleryModalProps> = ({
  isOpen,
  onClose,
  onShowToast,
  isMonthsaryTheme = false,
}) => {
  const { partner, fetchConversationMediaPage } = useChat();
  const [items, setItems] = useState<MediaItem[]>([]);
  const [isInitialLoading, setIsInitialLoading] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);

  const cursorRef = useRef<string | null>(null);
  const isFetchingRef = useRef(false);
  const sessionIdRef = useRef(0);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  // Fetch initial page whenever gallery opens
  useEffect(() => {
    if (!isOpen) {
      setSelectedIndex(null);
      return;
    }

    const activeSession = ++sessionIdRef.current;
    cursorRef.current = null;
    isFetchingRef.current = true;
    setIsInitialLoading(true);
    setItems([]);
    setHasMore(false);

    fetchConversationMediaPage(undefined, GALLERY_PAGE_SIZE)
      .then((res) => {
        if (sessionIdRef.current !== activeSession) return;
        setItems(res.items);
        setHasMore(res.hasMore);
        cursorRef.current = res.nextCursor;
      })
      .finally(() => {
        if (sessionIdRef.current !== activeSession) return;
        isFetchingRef.current = false;
        setIsInitialLoading(false);
      });
  }, [isOpen, fetchConversationMediaPage]);

  // Close gallery with Escape when full-screen MediaViewer is not open
  useEffect(() => {
    if (!isOpen || selectedIndex !== null) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, selectedIndex, onClose]);

  const loadMore = useCallback(async () => {
    if (!isOpen || !hasMore || isFetchingRef.current || !cursorRef.current) return;

    const activeSession = sessionIdRef.current;
    isFetchingRef.current = true;
    setIsLoadingMore(true);

    try {
      const res = await fetchConversationMediaPage(cursorRef.current, GALLERY_PAGE_SIZE);
      if (sessionIdRef.current !== activeSession) return;

      setItems((prev) => {
        const seenIds = new Set(prev.map((m) => m.id));
        const uniqueNext = res.items.filter((m) => !seenIds.has(m.id));
        return [...prev, ...uniqueNext];
      });
      setHasMore(res.hasMore);
      cursorRef.current = res.nextCursor;
    } finally {
      if (sessionIdRef.current === activeSession) {
        isFetchingRef.current = false;
        setIsLoadingMore(false);
      }
    }
  }, [isOpen, hasMore, fetchConversationMediaPage]);

  // IntersectionObserver for smooth lazy pagination
  useEffect(() => {
    if (!isOpen || !hasMore) return;
    const sentinel = sentinelRef.current;
    const root = scrollRef.current;
    if (!sentinel || !root) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          loadMore();
        }
      },
      { root, rootMargin: '200px 0px' }
    );

    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [isOpen, hasMore, loadMore]);

  // Pre-fetch next page when swiping close to the end inside full-screen MediaViewer
  useEffect(() => {
    if (selectedIndex !== null && hasMore && selectedIndex >= items.length - 3) {
      loadMore();
    }
  }, [selectedIndex, hasMore, items.length, loadMore]);

  if (!isOpen) return null;

  const formatDuration = (secs?: number) => {
    if (typeof secs !== 'number' || secs <= 0) return null;
    return `${Math.floor(secs / 60)}:${(secs % 60).toString().padStart(2, '0')}`;
  };

  return (
    <div
      className={`fixed inset-0 z-[80] flex flex-col items-center animate-fade-in ${
        isMonthsaryTheme ? 'bg-[#0C0103] text-[#FFF1F3]' : 'bg-[#000000] text-white'
      }`}
    >
      <div
        className={`w-full max-w-[751px] flex-1 min-h-0 flex flex-col border-x overflow-hidden ${
          isMonthsaryTheme ? 'border-[#3D0D17]' : 'border-[#1A1A1A]/60'
        }`}
      >
        {/* Minimal Gallery Top Bar */}
        <header
          className={`shrink-0 px-3.5 py-3 flex items-center gap-3 border-b select-none ${
            isMonthsaryTheme
              ? 'bg-[#170308]/95 border-[#3F0E19]'
              : 'bg-[#000000] border-[#1A1A1A]'
          }`}
        >
          <button
            type="button"
            onClick={onClose}
            aria-label="Back to chat"
            className={`p-1.5 -ml-1 rounded-full active:scale-95 transition-all cursor-pointer ${
              isMonthsaryTheme ? 'text-[#FCECEF] hover:bg-[#330913]' : 'text-white hover:bg-[#1A1A1A]'
            }`}
          >
            <ArrowLeft className="w-5 h-5 stroke-[2]" />
          </button>

          <div className="min-w-0">
            <h2 className="text-[15.5px] font-semibold tracking-tight leading-tight">
              Shared Media
            </h2>
            <p
              className={`text-[12px] truncate mt-0.5 ${
                isMonthsaryTheme ? 'text-[#C98C9B]' : 'text-[#737373]'
              }`}
            >
              {partner.name}
            </p>
          </div>
        </header>

        {/* Scrollable 3-Column Media Grid */}
        <div
          ref={scrollRef}
          className="flex-1 min-h-0 overflow-y-auto p-1.5 sm:p-2 no-scrollbar overscroll-contain"
        >
          {isInitialLoading ? (
            <div className="h-full flex flex-col items-center justify-center py-16 gap-3 select-none">
              <Loader2
                className={`w-6 h-6 animate-spin ${
                  isMonthsaryTheme ? 'text-[#E57391]' : 'text-[#B6A4DC]'
                }`}
              />
              <span className={`text-xs ${isMonthsaryTheme ? 'text-[#C98C9B]' : 'text-neutral-400'}`}>
                Loading shared media...
              </span>
            </div>
          ) : items.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center py-20 px-6 text-center select-none">
              <div
                className={`w-12 h-12 rounded-full border flex items-center justify-center mb-3 ${
                  isMonthsaryTheme
                    ? 'bg-[#25070F] border-[#4E1523] text-[#D696A6]'
                    : 'bg-[#121212] border-[#262626] text-neutral-500'
                }`}
              >
                <ImageIcon className="w-5 h-5 stroke-[1.7]" />
              </div>
              <p className="text-sm font-medium">No shared media yet</p>
              <p className={`text-xs mt-1 ${isMonthsaryTheme ? 'text-[#C98C9B]' : 'text-[#737373]'}`}>
                Photos and videos from this conversation appear here.
              </p>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-3 gap-1 sm:gap-1.5">
                {items.map((media, idx) => {
                  const videoItem = isVideoUrl(media.url, media.type);
                  const durationLabel = formatDuration(media.duration);

                  return (
                    <button
                      key={media.id}
                      type="button"
                      onClick={() => setSelectedIndex(idx)}
                      aria-label={videoItem ? `Open video (${idx + 1})` : `Open photo (${idx + 1})`}
                      className={`relative aspect-square overflow-hidden rounded-lg group cursor-pointer focus:outline-none ${
                        isMonthsaryTheme ? 'bg-[#1D040B]' : 'bg-[#111111]'
                      }`}
                    >
                      {videoItem ? (
                        <>
                          <video
                            src={media.url.startsWith('data:') ? media.url : `${media.url}#t=0.1`}
                            muted
                            playsInline
                            preload="metadata"
                            className="w-full h-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
                          />
                          <div className="absolute inset-0 bg-black/15 group-hover:bg-black/25 transition-colors flex items-center justify-center">
                            <div className="w-8 h-8 rounded-full bg-black/55 backdrop-blur-xs border border-white/25 flex items-center justify-center text-white shadow-sm">
                              <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                            </div>
                          </div>
                          {durationLabel && (
                            <span className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded bg-black/70 text-[10px] font-medium text-white tabular-nums">
                              {durationLabel}
                            </span>
                          )}
                        </>
                      ) : (
                        <img
                          src={media.url}
                          alt={media.caption || 'Shared photo'}
                          loading="lazy"
                          decoding="async"
                          className="w-full h-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
                        />
                      )}
                    </button>
                  );
                })}
              </div>

              {/* Infinite scroll pagination sentinel */}
              <div ref={sentinelRef} className="py-4 flex items-center justify-center">
                {isLoadingMore && (
                  <div className="flex items-center gap-2 text-xs text-neutral-400">
                    <Loader2
                      className={`w-4 h-4 animate-spin ${
                        isMonthsaryTheme ? 'text-[#E57391]' : 'text-[#B6A4DC]'
                      }`}
                    />
                    <span>Loading more...</span>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {/* Full-Screen Swipeable Media Viewer */}
      <MediaViewer
        item={selectedIndex !== null ? items[selectedIndex] || null : null}
        items={items}
        currentIndex={selectedIndex}
        onNavigate={(nextIdx) => setSelectedIndex(nextIdx)}
        onClose={() => setSelectedIndex(null)}
        onShowToast={onShowToast}
      />
    </div>
  );
};
