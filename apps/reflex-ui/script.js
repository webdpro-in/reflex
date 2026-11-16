const nav = document.querySelector('.site-nav');
const revealItems = document.querySelectorAll('.reveal');
const orb = document.querySelector('.cursor-orb');
const mascot = document.querySelector('#reflexMascot');
const mascotDock = document.querySelector('#mascotDock');
const mascotWash = document.querySelector('#mascotWash');
const mascotBody = document.querySelector('#mascotBody');
const mascotEyes = document.querySelector('#mascotEyes');
const mascotBlink = document.querySelector('#mascotBlink');

let mascotPointerX = window.innerWidth * 0.5;
let mascotPointerY = window.innerHeight * 0.5;
let mascotX = 0;
let mascotY = 0;
let mascotScale = 0.3;
let mascotRunning = false;
let previousScrollY = window.scrollY;
let mascotWorkTarget = null;

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

function mascotDockState() {
  const dock = mascotDock?.getBoundingClientRect();
  const size = mascot?.offsetWidth || 180;
  const dockSize = dock?.width || 28;
  return {
    x: (dock?.left || 22) + dockSize / 2 - size / 2,
    y: (dock?.top || 20) + dockSize / 2 - size / 2,
    scale: dockSize / (size * 0.43),
  };
}

function placeMascot({ x, y, scale }, rotation = 0) {
  if (!mascot) return;
  mascot.style.transform = `translate3d(${x}px, ${y}px, 0) scale(${scale}) rotate(${rotation}deg)`;
}

function revealPlatform() {
  document.documentElement.classList.remove('mascot-loading');
  document.documentElement.classList.add('platform-visible');
}

function runMascotCompanion() {
  if (!mascot || !mascotDock || mascotRunning) return;
  mascotRunning = true;
  mascot.classList.add('is-present');

  const follow = () => {
    const dock = mascotDockState();
    const pageRange = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
    const progress = clamp(window.scrollY / pageRange, 0, 1);
    const scrollVelocity = window.scrollY - previousScrollY;
    previousScrollY = window.scrollY;
    const travel = Math.min(window.innerHeight * 0.38, 330);
    let targetX = dock.x + Math.sin(progress * Math.PI * 5) * 18 + progress * 10;
    let targetY = clamp(dock.y + progress * travel + Math.sin(window.scrollY * 0.006) * 7, dock.y, window.innerHeight - 120);
    let targetScale = dock.scale * (1 + Math.min(0.18, Math.abs(scrollVelocity) * 0.008));
    if (progress > 0.012) {
      targetX = dock.x - 24 + Math.sin(progress * Math.PI * 5) * 7;
      targetScale *= 0.86;
    }
    if (mascotWorkTarget?.isConnected) {
      const workRect = mascotWorkTarget.getBoundingClientRect();
      if (workRect.bottom > 0 && workRect.top < window.innerHeight) {
        const size = mascot.offsetWidth || 180;
        targetX = workRect.right - size * 0.54;
        targetY = workRect.top - size * 0.18;
        targetScale = dock.scale * 1.28;
      }
    }

    mascotX += (targetX - mascotX) * 0.09;
    mascotY += (targetY - mascotY) * 0.09;
    mascotScale += (targetScale - mascotScale) * 0.08;
    placeMascot({ x: mascotX, y: mascotY, scale: mascotScale }, Math.sin(progress * Math.PI * 4) * 4);

    const nx = clamp((mascotPointerX / window.innerWidth - 0.5) * 2, -1, 1);
    const ny = clamp((mascotPointerY / window.innerHeight - 0.5) * 2, -1, 1);
    if (mascotBody) mascotBody.style.transform = `perspective(700px) rotateX(${-ny * 10}deg) rotateY(${nx * 14}deg) rotateZ(${nx * 2}deg)`;
    if (mascotEyes) mascotEyes.style.transform = `translate(${nx * 8}px, ${ny * 5}px) rotate(${nx * 3}deg)`;
    requestAnimationFrame(follow);
  };
  requestAnimationFrame(follow);
}

function launchMascot() {
  if (!mascot || !mascotDock) return;
  const dock = mascotDockState();
  const size = mascot.offsetWidth || 180;
  const centerX = window.innerWidth / 2 - size / 2;
  const centerY = window.innerHeight / 2 - size / 2;
  const startX = window.innerWidth - size * 0.55;
  const fullScale = Math.max(3.2, Math.min(window.innerWidth, window.innerHeight) * 1.2 / size);
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  mascotX = dock.x;
  mascotY = dock.y;
  mascotScale = dock.scale;
  if (reducedMotion) {
    mascot.style.opacity = '1';
    placeMascot(dock);
    mascot.classList.add('is-present');
    revealPlatform();
    return;
  }

  mascotWash.style.visibility = 'visible';
  const washAnimation = mascotWash.animate([
    { opacity: 0, offset: 0 },
    { opacity: 0, offset: 0.22 },
    { opacity: 0.96, offset: 0.43 },
    { opacity: 0.96, offset: 0.66 },
    { opacity: 0, offset: 1 },
  ], { duration: 4200, easing: 'ease-in-out', fill: 'forwards' });

  const flight = mascot.animate([
    { opacity: 0, transform: `translate3d(${startX}px, -35px, 0) scale(.12) rotate(-28deg)`, offset: 0 },
    { opacity: 1, transform: `translate3d(${startX - 35}px, 28px, 0) scale(.28) rotate(-18deg)`, offset: 0.14 },
    { opacity: 1, transform: `translate3d(${centerX}px, ${centerY}px, 0) scale(${fullScale * 0.42}) rotate(8deg)`, offset: 0.38 },
    { opacity: 1, transform: `translate3d(${centerX}px, ${centerY}px, 0) scale(${fullScale}) rotate(0deg)`, offset: 0.56 },
    { opacity: 1, transform: `translate3d(${centerX}px, ${centerY}px, 0) scale(${fullScale * 0.96}) rotate(-2deg)`, offset: 0.7 },
    { opacity: 1, transform: `translate3d(${dock.x - 5}px, ${dock.y - 4}px, 0) scale(${dock.scale * 1.2}) rotate(7deg)`, offset: 0.92 },
    { opacity: 1, transform: `translate3d(${dock.x}px, ${dock.y}px, 0) scale(${dock.scale}) rotate(0deg)`, offset: 1 },
  ], { duration: 4200, easing: 'cubic-bezier(.2,.75,.18,1)', fill: 'forwards' });

  mascotBlink?.animate([
    { transform: 'scaleY(1)' },
    { transform: 'scaleY(.04)', offset: 0.2 },
    { transform: 'scaleY(1)', offset: 0.38 },
    { transform: 'scaleY(1)', offset: 0.62 },
    { transform: 'scaleY(.04)', offset: 0.78 },
    { transform: 'scaleY(1)' },
  ], { duration: 820, delay: 2250, easing: 'ease-in-out' });

  flight.finished.then(() => {
    flight.cancel();
    placeMascot(dock);
    mascot.style.opacity = '1';
    revealPlatform();
    runMascotCompanion();
  });
  washAnimation.finished.then(() => {
    mascotWash.style.visibility = 'hidden';
    washAnimation.cancel();
  });
}

document.querySelectorAll('.sector-card,.example-card,.cap-card,.step').forEach((card) => {
  card.addEventListener('pointerenter', () => {
    mascotWorkTarget?.classList.remove('is-being-worked');
    mascotWorkTarget = card;
    card.classList.add('is-being-worked');
  });
  card.addEventListener('pointerleave', () => {
    card.classList.remove('is-being-worked');
    if (mascotWorkTarget === card) mascotWorkTarget = null;
  });
});

const observer = new IntersectionObserver((entries) => {
  entries.forEach((entry) => { if (entry.isIntersecting) entry.target.classList.add('visible'); });
}, { threshold: 0.12 });
revealItems.forEach((item) => observer.observe(item));

window.addEventListener('scroll', () => nav.classList.toggle('scrolled', window.scrollY > 40), { passive: true });

window.addEventListener('pointermove', (event) => {
  mascotPointerX = event.clientX;
  mascotPointerY = event.clientY;
  if (!orb) return;
  orb.style.left = `${event.clientX - 9}px`;
  orb.style.top = `${event.clientY - 9}px`;
});

if (document.readyState === 'complete') launchMascot();
else window.addEventListener('load', launchMascot, { once: true });
window.setTimeout(revealPlatform, 5200);

document.querySelectorAll('.magnetic').forEach((button) => {
  button.addEventListener('pointermove', (event) => {
    const box = button.getBoundingClientRect();
    const x = (event.clientX - box.left - box.width / 2) * 0.16;
    const y = (event.clientY - box.top - box.height / 2) * 0.16;
    button.style.transform = `translate(${x}px, ${y}px)`;
  });
  button.addEventListener('pointerleave', () => { button.style.transform = ''; });
});

const form = document.querySelector('.access-form');
form?.addEventListener('submit', (event) => {
  event.preventDefault();
  const button = form.querySelector('button');
  button.innerHTML = 'You’re on the list <span>✓</span>';
  button.style.background = '#c9c9ff';
  form.querySelector('input').value = '';
});

const pathDot = document.querySelector('.path-dot');
window.addEventListener('scroll', () => {
  if (!pathDot) return;
  const progress = Math.min(1, Math.max(0, (window.scrollY - 1100) / 700));
  pathDot.style.left = `${18 + progress * 64}%`;
}, { passive: true });
