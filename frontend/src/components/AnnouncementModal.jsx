import { useEffect, useRef } from 'react';

// One-time notice for the Open board. Escape, the close button and the backdrop
// all dismiss it; the parent records that it was seen.
export default function AnnouncementModal({ isGuest, onClose }) {
  const okRef = useRef(null);
  const restoreFocusRef = useRef(null);

  // Focus the OK button so Enter dismisses; focus returns to the opener on close.
  useEffect(() => {
    restoreFocusRef.current = document.activeElement;
    okRef.current?.focus();

    return () => {
      const previous = restoreFocusRef.current;
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (event) => {
      if (event.key === 'Escape') onClose?.();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  return (
    <div className="info-overlay" role="presentation" onClick={onClose}>
      <section
        className="info-card announcement-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="announcement-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="announcement-head">
          <span className="announcement-tag">New</span>
          <h2 id="announcement-title">{isGuest ? 'Leaderboard' : 'Open leaderboard'}</h2>
          <button type="button" className="info-close" onClick={onClose} aria-label="Close dialog">
            ×
          </button>
        </div>

        <div className="info-copy announcement-copy">
          <p>
            {isGuest
              ? 'Guests can now join the leaderboard. Check your rank in the ledger.'
              : "There's now a leaderboard open to guests. Join it to compare yourself with your players outside 42."}
          </p>

          <div className="announcement-actions">
            <button ref={okRef} type="button" className="announcement-btn" onClick={onClose}>
              Got it
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
