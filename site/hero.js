// The night map on the start page: one light per municipality that publishes open data.
(function () {
  const canvas = document.getElementById('lights');
  if (!canvas || !canvas.getContext) return;
  const ctx = canvas.getContext('2d');
  const still = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  fetch('api/v1/lights.json')
    .then(function (r) {
      return r.json();
    })
    .then(function (data) {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = data.width * dpr;
      canvas.height = data.height * dpr;
      const lands = data.lands.map(function (d) {
        return new Path2D(d);
      });
      // Brightest places switch on first, the rest follow within a second and a half.
      const lights = data.lights.slice().sort(function (a, b) {
        return b[2] - a[2];
      });
      let start = null;

      function frame(now) {
        if (start === null) start = now;
        // A hidden tab gets the finished picture at once instead of a paused animation.
        const t = still || document.hidden ? 1 : Math.min(1, (now - start) / 1500);
        const shown = Math.ceil(lights.length * t * t);
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, data.width, data.height);
        ctx.globalCompositeOperation = 'source-over';
        ctx.lineJoin = 'round';
        ctx.lineWidth = 1;
        lands.forEach(function (p) {
          ctx.fillStyle = '#111a30';
          ctx.fill(p, 'evenodd');
          ctx.strokeStyle = '#3a4768';
          ctx.stroke(p);
        });
        ctx.globalCompositeOperation = 'lighter';
        for (let i = 0; i < shown; i++) {
          const l = lights[i],
            r = 0.5 + Math.sqrt(l[2]) * 0.12;
          ctx.fillStyle = 'rgba(255,196,100,0.17)';
          ctx.beginPath();
          ctx.arc(l[0], l[1], r * 3, 0, 6.2832);
          ctx.fill();
          ctx.fillStyle = 'rgba(255,238,196,0.95)';
          ctx.beginPath();
          ctx.arc(l[0], l[1], r * 0.55 + 0.35, 0, 6.2832);
          ctx.fill();
        }
        if (t < 1) requestAnimationFrame(frame);
      }
      frame(performance.now());
    })
    .catch(function () {
      canvas.parentNode.hidden = true;
    });
})();
