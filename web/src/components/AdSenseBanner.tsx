import React, { useEffect, useRef, useState } from 'react';

declare global {
  interface Window {
    adsbygoogle?: any[] & { loaded?: boolean };
  }
}

interface AdSenseBannerProps {
  slot?: string;
  format?: 'auto' | 'horizontal' | 'rectangle';
  responsive?: boolean;
  className?: string;
}

export const AdSenseBanner: React.FC<AdSenseBannerProps> = ({
  slot = '1062617259',
  format = 'auto',
  responsive = true,
  className = ''
}) => {
  const adRef = useRef<HTMLModElement | null>(null);
  const [adHidden, setAdHidden] = useState(false);

  useEffect(() => {
    const insEl = adRef.current;
    if (!insEl) return;

    let observer: MutationObserver | null = null;
    let checkTimer: ReturnType<typeof setTimeout> | null = null;

    try {
      // Only push once per <ins> element
      if (!insEl.getAttribute('data-adsbygoogle-status')) {
        (window.adsbygoogle = window.adsbygoogle || []).push({});
      }

      // Watch for AdSense marking the slot as unfilled or failing
      observer = new MutationObserver(() => {
        const status = insEl.getAttribute('data-ad-status');
        if (status === 'unfilled') {
          setAdHidden(true);
        }
      });
      observer.observe(insEl, { attributes: true, attributeFilter: ['data-ad-status'] });

      // Detect ad-blocker or blocked doubleclick frame after script settle
      checkTimer = setTimeout(() => {
        const status = insEl.getAttribute('data-ad-status');
        const hasLoaded = window.adsbygoogle && (window.adsbygoogle as any).loaded === true;
        if (status === 'unfilled' || (!hasLoaded && insEl.clientHeight < 20)) {
          setAdHidden(true);
        }
      }, 3500);
    } catch (e) {
      console.warn('AdSense ad push notice:', e);
      setAdHidden(true);
    }

    return () => {
      observer?.disconnect();
      if (checkTimer) clearTimeout(checkTimer);
    };
  }, [slot]);

  if (adHidden) return null;

  return (
    <div
      className={`my-4 p-3 rounded-2xl bg-[#111827]/80 border border-gray-800/80 shadow-lg shadow-cyan-950/20 backdrop-blur-sm transition-all overflow-hidden ${className}`}
    >
      {/* Official AdSense Compliant Label */}
      <div className="flex items-center justify-between pb-2 mb-2 border-b border-gray-800/60">
        <div className="flex items-center space-x-1.5">
          <span className="w-1.5 h-1.5 rounded-full bg-cyan-400 animate-pulse"></span>
          <span className="text-[10px] font-bold tracking-wider uppercase text-gray-400">
            Advertisement &bull; Google AdSense
          </span>
        </div>
        <span className="text-[9px] text-gray-400">Sponsored</span>
      </div>

      {/* Ad Container */}
      <div className="min-h-[90px] flex items-center justify-center bg-[#0B0F19]/60 rounded-xl overflow-hidden py-1">
        <ins
          ref={adRef}
          className="adsbygoogle"
          style={{ display: 'block', minWidth: '250px', width: '100%' }}
          data-ad-client="ca-pub-8661538987218500"
          data-ad-slot={slot}
          data-ad-format={format}
          data-full-width-responsive={responsive ? 'true' : 'false'}
        ></ins>
      </div>
    </div>
  );
};
