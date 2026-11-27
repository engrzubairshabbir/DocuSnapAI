import React, { useState, useEffect } from 'react';
import { Share, PlusSquare, X } from 'lucide-react';

const DISMISS_KEY = 'docusnap_ios_prompt_dismissed_until';
const DISMISS_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

export const IosInstallPrompt: React.FC = () => {
  const [showPrompt, setShowPrompt] = useState(false);
  const [iosBrowser, setIosBrowser] = useState<'safari' | 'chrome' | 'other'>('safari');

  useEffect(() => {
    const ua = navigator.userAgent;
    // Detect iOS device (iPhone/iPad/iPod, including iPadOS desktop-mode UA)
    const isIos =
      (/iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) &&
      !(window as unknown as { MSStream: unknown }).MSStream;

    // Hide completely if already running in standalone PWA mode
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (navigator as unknown as { standalone?: boolean }).standalone === true;

    // Check 7-day dismissal TTL in localStorage
    const dismissedUntilRaw = localStorage.getItem(DISMISS_KEY);
    const dismissedUntil = dismissedUntilRaw ? Number(dismissedUntilRaw) : 0;
    const isDismissed = Number.isFinite(dismissedUntil) && Date.now() < dismissedUntil;

    if (isIos && !isStandalone && !isDismissed) {
      if (/CriOS/i.test(ua)) {
        setIosBrowser('chrome');
      } else if (!/FxiOS/i.test(ua)) {
        setIosBrowser('safari');
      } else {
        setIosBrowser('other');
      }
      setShowPrompt(true);
    }
  }, []);

  if (!showPrompt) return null;

  const handleDismiss = () => {
    localStorage.setItem(DISMISS_KEY, String(Date.now() + DISMISS_TTL_MS));
    setShowPrompt(false);
  };

  return (
    <div className="fixed inset-x-0 bottom-0 z-50 p-4 pb-6 bg-[#111827]/95 backdrop-blur-md border-t border-gray-800 shadow-2xl animate-in slide-in-from-bottom duration-300">
      <div className="max-w-md mx-auto">
        <div className="flex items-start justify-between">
          <div className="flex items-center space-x-3">
            <img
              src="./apple-touch-icon.png"
              alt="DocuSnap AI"
              className="w-10 h-10 rounded-xl object-cover shadow-lg shadow-cyan-500/20 border border-gray-700/60"
            />
            <div>
              <h3 className="font-semibold text-white text-sm">Install DocuSnap AI on iPhone</h3>
              <p className="text-xs text-gray-400">Add to Home Screen for native offline experience</p>
            </div>
          </div>
          <button
            onClick={handleDismiss}
            aria-label="Close install prompt"
            className="text-gray-400 hover:text-white p-1 rounded-lg"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="mt-4 space-y-2.5 text-xs text-gray-300 bg-[#1F2937]/80 p-3 rounded-xl border border-gray-700/60">
          {iosBrowser === 'chrome' ? (
            <>
              <div className="flex items-center space-x-2">
                <span className="flex-shrink-0 w-5 h-5 rounded-full bg-blue-500/20 text-blue-400 flex items-center justify-center font-bold text-[11px]">1</span>
                <span>
                  Tap the <strong>Share</strong> button <Share className="w-3.5 h-3.5 inline mx-1 text-blue-400" /> at the top-right address bar
                </span>
              </div>
              <div className="flex items-center space-x-2">
                <span className="flex-shrink-0 w-5 h-5 rounded-full bg-blue-500/20 text-blue-400 flex items-center justify-center font-bold text-[11px]">2</span>
                <span>
                  Scroll down and select <strong>Add to Home Screen</strong> <PlusSquare className="w-3.5 h-3.5 inline mx-1 text-emerald-400" /> (or open in Safari for full offline support)
                </span>
              </div>
            </>
          ) : (
            <>
              <div className="flex items-center space-x-2">
                <span className="flex-shrink-0 w-5 h-5 rounded-full bg-blue-500/20 text-blue-400 flex items-center justify-center font-bold text-[11px]">1</span>
                <span>
                  Tap the <strong>Share</strong> button <Share className="w-3.5 h-3.5 inline mx-1 text-blue-400" /> at the bottom bar
                </span>
              </div>
              <div className="flex items-center space-x-2">
                <span className="flex-shrink-0 w-5 h-5 rounded-full bg-blue-500/20 text-blue-400 flex items-center justify-center font-bold text-[11px]">2</span>
                <span>
                  Scroll down and select <strong>Add to Home Screen</strong> <PlusSquare className="w-3.5 h-3.5 inline mx-1 text-emerald-400" />
                </span>
              </div>
            </>
          )}
        </div>

        <button
          onClick={handleDismiss}
          className="mt-3 w-full py-2 bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium rounded-lg transition-colors"
        >
          Got it
        </button>
      </div>
    </div>
  );
};
