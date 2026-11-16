import { useEffect, useRef } from 'react';

const CURSOR_PATH = 'M142 82C132 75 119 78 115 91L151 374C153 390 170 399 184 389L250 340C258 334 268 330 278 330H363C379 330 388 312 378 300L157 91C153 87 148 84 142 82Z';

export function CursorGlyph({ id = 'cursor' }) {
  return (
    <svg viewBox="0 0 500 500" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <path id={`${id}-shape`} d={CURSOR_PATH} />
        <linearGradient id={`${id}-body`} x1="15%" y1="5%" x2="90%" y2="95%">
          <stop offset="0" stopColor="#fff" />
          <stop offset=".55" stopColor="#eef9ff" />
          <stop offset="1" stopColor="#a8dcff" />
        </linearGradient>
        <linearGradient id={`${id}-eye`} x1="0" y1="0" x2="1" y2="1">
          <stop stopColor="#075bff" />
          <stop offset="1" stopColor="#14a9ff" />
        </linearGradient>
        <filter id={`${id}-glow`} x="-70%" y="-70%" width="240%" height="240%">
          <feDropShadow dx="0" dy="8" stdDeviation="12" floodColor="#159cf5" floodOpacity=".52" />
        </filter>
        <clipPath id={`${id}-clip`}><use href={`#${id}-shape`} /></clipPath>
      </defs>
      <g className="cursor-body" filter={`url(#${id}-glow)`}>
        <use href={`#${id}-shape`} fill={`url(#${id}-body)`} />
        <use href={`#${id}-shape`} fill="none" stroke="#70cfff" strokeWidth="4" />
      </g>
      <g clipPath={`url(#${id}-clip)`} className="cursor-eyes">
        <g className="cursor-blink">
          <g className="cursor-eye cursor-eye-left">
            <ellipse cx="207" cy="246" rx="19" ry="35" fill={`url(#${id}-eye)`} />
            <circle cx="201" cy="235" r="5" fill="#fff" />
          </g>
          <g className="cursor-eye cursor-eye-right">
            <ellipse cx="266" cy="215" rx="19" ry="35" fill={`url(#${id}-eye)`} />
            <circle cx="260" cy="204" r="5" fill="#fff" />
          </g>
        </g>
      </g>
    </svg>
  );
}

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

/**
 * A continuous velocity-driven spring rig. The cursor silhouette stays fixed
 * and recognisable; only its subtle posture and gaze respond to movement.
 */
function useCursorMotion(ref, {
  velocityScale = 760,
  maxTilt = 8,
  maxEye = 9,
  maxEyeY = 6,
  maxShift = 3,
  maxBodyY = 1.5,
  maxSkew = 1.8,
  stiffness = 92,
  damping = 19.5,
} = {}) {
  useEffect(() => {
    const element = ref.current;
    if (!element) return undefined;

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let frame;
    let previousX;
    let previousY;
    let previousTime = performance.now();
    let currentX = 0;
    let currentY = 0;
    let springVelocityX = 0;
    let springVelocityY = 0;

    const setRig = (horizontal, vertical) => {
      const x = clamp(horizontal, -1.14, 1.14);
      const y = clamp(vertical, -1.08, 1.08);
      const energy = clamp(Math.abs(x) * .72 + Math.abs(y) * .28, 0, 1);

      element.style.setProperty('--rig-tilt', `${x * maxTilt}deg`);
      element.style.setProperty('--rig-eye-x', `${x * maxEye}px`);
      element.style.setProperty('--rig-eye-y', `${y * maxEyeY}px`);
      element.style.setProperty('--rig-eye-roll', `${x * 1.2}deg`);
      element.style.setProperty('--rig-shift', `${x * maxShift}px`);
      element.style.setProperty('--rig-body-y', `${y * maxBodyY}px`);
      element.style.setProperty('--rig-skew', `${x * -maxSkew}deg`);
      element.style.setProperty('--rig-scale-x', `${1 + energy * .026}`);
      element.style.setProperty('--rig-scale-y', `${1 - energy * .012 + Math.abs(y) * .012}`);
    };

    const animate = (now) => {
      const rect = element.getBoundingClientRect();
      const centerX = rect.left + rect.width / 2;
      const centerY = rect.top + rect.height / 2;
      const elapsed = Math.min(Math.max((now - previousTime) / 1000, 1 / 240), .034);
      const velocityX = previousX === undefined ? 0 : (centerX - previousX) / elapsed;
      const velocityY = previousY === undefined ? 0 : (centerY - previousY) / elapsed;
      const speed = Math.hypot(velocityX, velocityY);
      const strength = reducedMotion.matches ? 0 : Math.tanh(speed / velocityScale);
      const targetX = speed > .01 ? (velocityX / speed) * strength : 0;
      const targetY = speed > .01 ? (velocityY / speed) * strength : 0;

      const accelerationX = (targetX - currentX) * stiffness - springVelocityX * damping;
      const accelerationY = (targetY - currentY) * stiffness - springVelocityY * damping;
      springVelocityX += accelerationX * elapsed;
      springVelocityY += accelerationY * elapsed;
      currentX += springVelocityX * elapsed;
      currentY += springVelocityY * elapsed;

      if (Math.abs(targetX) < .0001 && Math.abs(currentX) < .0001 && Math.abs(springVelocityX) < .0001) {
        currentX = 0;
        springVelocityX = 0;
      }
      if (Math.abs(targetY) < .0001 && Math.abs(currentY) < .0001 && Math.abs(springVelocityY) < .0001) {
        currentY = 0;
        springVelocityY = 0;
      }

      setRig(currentX, currentY);
      previousX = centerX;
      previousY = centerY;
      previousTime = now;
      frame = window.requestAnimationFrame(animate);
    };

    setRig(0, 0);
    frame = window.requestAnimationFrame(animate);
    return () => window.cancelAnimationFrame(frame);
  }, [ref, velocityScale, maxTilt, maxEye, maxEyeY, maxShift, maxBodyY, maxSkew, stiffness, damping]);
}

export function ReflexCursor({ ready, onReady }) {
  const characterRef = useRef(null);
  useCursorMotion(characterRef);

  useEffect(() => {
    const timer = window.setTimeout(onReady, 5600);
    return () => window.clearTimeout(timer);
  }, [onReady]);

  return (
    <>
      <div className={`intro-screen ${ready ? 'is-gone' : ''}`} aria-hidden="true"><span>REFLEX</span></div>
      <div ref={characterRef} className={`reflex-character ${ready ? 'is-settled' : 'is-entering'}`} aria-hidden="true">
        <CursorGlyph id="intro-cursor" />
      </div>
    </>
  );
}

export function GridCursor({ index, color }) {
  const cursorRef = useRef(null);
  useCursorMotion(cursorRef, {
    velocityScale: 420,
    maxTilt: 7,
    maxEye: 4.2,
    maxEyeY: 3.1,
    maxShift: 1.5,
    maxBodyY: 1,
    maxSkew: 1.4,
    stiffness: 100,
    damping: 20,
  });

  const route = index % 3;
  const id = `grid-agent-${index}`;
  return (
    <span ref={cursorRef} className={`grid-cursor cursor-route-${route}`} style={{ '--cursor-color': color, '--cursor-delay': `${-(index * .57)}s` }} aria-hidden="true">
      <svg viewBox="0 0 500 500">
        <defs>
          <linearGradient id={`${id}-body`} x1="15%" y1="5%" x2="90%" y2="95%">
            <stop offset="0" stopColor="#fff" />
            <stop offset="1" stopColor={color} />
          </linearGradient>
          <filter id={`${id}-glow`} x="-60%" y="-60%" width="220%" height="220%">
            <feDropShadow dx="0" dy="10" stdDeviation="12" floodColor={color} floodOpacity=".5" />
          </filter>
        </defs>
        <g className="grid-cursor-body" filter={`url(#${id}-glow)`}>
          <path d={CURSOR_PATH} fill={`url(#${id}-body)`} stroke="rgba(255,255,255,.92)" strokeWidth="8" />
        </g>
        <g className="grid-cursor-eyes" fill={color}>
          <ellipse cx="207" cy="246" rx="21" ry="37" />
          <ellipse cx="266" cy="215" rx="21" ry="37" />
          <circle cx="201" cy="235" r="6" fill="#fff" />
          <circle cx="260" cy="204" r="6" fill="#fff" />
        </g>
      </svg>
      <b />
    </span>
  );
}
