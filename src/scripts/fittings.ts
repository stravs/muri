// Product stills share the cabinet's materials, sun and room environment.
// Only the fan, meter and camera step through frames; all six sleep at rest.
export function connectFittings(root: HTMLElement, inputs: HTMLInputElement[]) {
  const switches = inputs.map(input => ({ input, card: input.closest<HTMLElement>('[data-fuse]')! }));
  const impeller = root.querySelector<HTMLElement>('[data-impeller]')!;
  const fanInput = inputs[2]; // F3
  const poses = switches.flatMap(({ card, input }) => {
    const photo = card.querySelector<HTMLElement>('[data-travel]');
    return photo ? [{ photo, input, value: 0, seconds: Number(photo.dataset.travel) }] : [];
  });
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let power = false, inView = false, target = 0, speed = 0, angle = 0, frame = 0, last = 0;

  function draw() {
    // Twelve exposures over one blade pitch (72°); the last is a long exposure at full speed.
    const index = speed >= 0.94 ? 12 : Math.floor(angle / 6);
    impeller.style.backgroundPositionX = `${100 * index / 12}%`;
  }
  function advancePoses(dt: number) {
    let moving = false;
    for (const pose of poses) {
      const end = Number(power && pose.input.checked);
      if (pose.value === end) continue;
      pose.value = end ? Math.min(1, pose.value + dt / pose.seconds) : Math.max(0, pose.value - dt / pose.seconds);
      const t = pose.value;
      // Nine daytime exposures; the last row is the unpowered night view.
      pose.photo.style.setProperty('--pose', `${100 * Math.round(8 * t * t * (3 - 2 * t)) / 9}%`);
      moving ||= t !== end;
    }
    return moving;
  }
  function tick(now: number) {
    const dt = Math.max(0, (now - last) / 1000);
    last = now;
    speed += (target - speed) * (1 - Math.exp(-dt * (target ? 4 : 2.4)));
    if (Math.abs(target - speed) < 0.012) speed = target;
    angle = (angle + speed * dt * 280) % 72;
    draw();
    const posing = advancePoses(dt);
    frame = speed !== target || posing ? requestAnimationFrame(tick) : 0;
  }
  function updateMotion() {
    if (reduced.matches || document.hidden || !inView) {
      cancelAnimationFrame(frame);
      frame = 0;
      speed = target;
      draw();
      advancePoses(Infinity);
    } else if (!frame && (speed !== target || poses.some(p => p.value !== Number(power && p.input.checked)))) {
      last = performance.now();
      frame = requestAnimationFrame(tick);
    }
  }
  function sync() {
    target = Number(power && fanInput.checked);
    for (const { card, input } of switches) card.toggleAttribute('data-powered', power && input.checked);
    updateMotion();
  }
  for (const input of inputs) input.disabled = false;
  root.addEventListener('change', sync);
  new IntersectionObserver(([entry]) => {
    inView = entry.isIntersecting;
    updateMotion();
  }).observe(root);
  const sprites = new IntersectionObserver(entries => {
    for (const { target, isIntersecting } of entries) {
      if (!isIntersecting) continue;
      target.setAttribute('data-near', '');
      sprites.unobserve(target);
    }
  }, { rootMargin: '240px' });
  root.querySelectorAll('[data-sprite]').forEach(sprite => sprites.observe(sprite));
  reduced.addEventListener('change', updateMotion);
  document.addEventListener('visibilitychange', updateMotion);
  sync();

  return (on: boolean) => { power = on; sync(); };
}
