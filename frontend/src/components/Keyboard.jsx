import { useRef } from 'react';

const ROWS = [
  ['q', 'w', 'e', 'r', 't', 'y', 'u', 'i', 'o', 'p'],
  ['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l'],
  ['enter', 'z', 'x', 'c', 'v', 'b', 'n', 'm', 'back'],
];

export default function Keyboard({ letterStates, onKey, disabled }) {
  // Touch/pen activates on pointerdown. The synthetic click that follows would
  // otherwise be the browser's late decision about which button was hit, which
  // can be delayed or land on the wrong key. Remember the pointer type so that
  // click ignores touch/pen but still handles mouse and keyboard activation.
  const lastPointerTypeRef = useRef('mouse');

  const pressKey = (key) => {
    if (!disabled) onKey(key);
  };

  const handlePointerDown = (e, k) => {
    lastPointerTypeRef.current = e.pointerType;
    if (e.pointerType === 'mouse' || disabled) return;
    // Also keeps the key from taking focus and leaving a highlight behind.
    e.preventDefault();
    pressKey(k);
  };

  const handleClick = (e, k) => {
    if (e.detail !== 0 && lastPointerTypeRef.current !== 'mouse') return;
    pressKey(k);
  };

  return (
    <div className="keyboard">
      {ROWS.map((row, i) => (
        <div className="kb-row" key={i}>
          {row.map((k) => {
            const isWide = k === 'enter' || k === 'back';
            const label = k === 'enter' ? 'ENTER' : k === 'back' ? 'DEL' : k;
            return (
              <button
                key={k}
                type="button"
                className={`key ${isWide ? 'wide' : ''} ${letterStates[k] || ''}`}
                onClick={(e) => handleClick(e, k)}
                onPointerDown={(e) => handlePointerDown(e, k)}
                disabled={disabled}
              >
                {label}
              </button>
            );
          })}
        </div>
      ))}
    </div>
  );
}
