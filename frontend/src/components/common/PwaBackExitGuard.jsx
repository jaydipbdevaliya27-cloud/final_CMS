import React, { useEffect, useRef, useState } from 'react';
import { LogOut } from 'lucide-react';

const checkIsPwaOrMobile = () => {
  if (typeof window === 'undefined') return false;
  const standalone =
    window.matchMedia?.('(display-mode: standalone)').matches ||
    window.matchMedia?.('(display-mode: minimal-ui)').matches ||
    window.navigator?.standalone === true;
  const smallTouch =
    window.innerWidth <= 900 &&
    ('ontouchstart' in window || navigator.maxTouchPoints > 0);
  return Boolean(standalone || smallTouch);
};

export const PwaBackExitGuard = () => {
  const [showExitConfirm, setShowExitConfirm] = useState(false);
  const isExitingRef = useRef(false);

  useEffect(() => {
    if (!checkIsPwaOrMobile()) return;

    if (!window.history.state?.cmsPwaGuard) {
      window.history.pushState({ cmsPwaGuard: true }, '', window.location.href);
    }

    const handlePopState = () => {
      if (isExitingRef.current) return;
      // Re-push guard entry so pressing back does not immediately exit the PWA
      window.history.pushState({ cmsPwaGuard: true }, '', window.location.href);
      setShowExitConfirm(true);
    };

    window.addEventListener('popstate', handlePopState);
    return () => {
      window.removeEventListener('popstate', handlePopState);
    };
  }, []);

  const handleStay = () => {
    setShowExitConfirm(false);
  };

  const handleExit = () => {
    isExitingRef.current = true;
    setShowExitConfirm(false);
    // Step back past the guard state and initial entry to exit the PWA
    window.history.go(-2);
  };

  if (!showExitConfirm) return null;

  return (
    <div
      onClick={handleStay}
      style={{
        position: 'fixed',
        inset: 0,
        backgroundColor: 'rgba(15, 23, 42, 0.55)',
        backdropFilter: 'blur(2px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '16px',
        zIndex: 99999,
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: '100%',
          maxWidth: '340px',
          backgroundColor: '#FFFFFF',
          borderRadius: '14px',
          border: '1px solid #CBD5E1',
          boxShadow: '0 20px 40px -10px rgba(15, 23, 42, 0.3)',
          padding: '20px',
          display: 'flex',
          flexDirection: 'column',
          gap: '14px',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <div
            style={{
              width: '38px',
              height: '38px',
              borderRadius: '10px',
              backgroundColor: '#FEF2F2',
              border: '1px solid #FECACA',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
            }}
          >
            <LogOut size={18} color="#DC2626" />
          </div>
          <div>
            <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 800, color: '#0F172A' }}>
              Exit Application?
            </h3>
            <p style={{ margin: '3px 0 0 0', fontSize: '12.5px', color: '#475569' }}>
              Are you sure you want to close the app?
            </p>
          </div>
        </div>

        <div style={{ display: 'flex', gap: '10px', justifyContent: 'flex-end', marginTop: '4px' }}>
          <button
            type="button"
            onClick={handleStay}
            style={{
              flex: 1,
              height: '38px',
              borderRadius: '8px',
              border: '1px solid #0D5C4E',
              backgroundColor: '#0D5C4E',
              color: '#FFFFFF',
              fontSize: '13px',
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            Stay in App
          </button>
          <button
            type="button"
            onClick={handleExit}
            style={{
              flex: 1,
              height: '38px',
              borderRadius: '8px',
              border: '1px solid #FECACA',
              backgroundColor: '#FEF2F2',
              color: '#DC2626',
              fontSize: '13px',
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            Exit
          </button>
        </div>
      </div>
    </div>
  );
};

