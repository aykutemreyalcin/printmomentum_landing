// Data report pages: one page-load moment for the 500-square figure.
// The squares rise in a diagonal wave, then the protected-name squares turn amber.
// No JS or reduced motion: the figure stays static and complete.
;(() => {
  const fig = document.querySelector('.rr-grid-fig')
  if (!fig || !('IntersectionObserver' in window)) return
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const cells = fig.querySelectorAll('.rr-grid i')
  const cols = 25
  let amber = 0
  cells.forEach((cell, i) => {
    const row = Math.floor(i / cols)
    const col = i % cols
    cell.style.setProperty('--d', `${(row + col) * 14}ms`)
    if (cell.classList.length) {
      cell.style.setProperty('--c', `${850 + amber * 22}ms`)
      amber++
    }
  })
  fig.classList.add('is-armed')
  const play = () => requestAnimationFrame(() => requestAnimationFrame(() => fig.classList.add('is-play')))
  const io = new IntersectionObserver(
    (entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        io.disconnect()
        play()
      }
    },
    { threshold: 0.25 },
  )
  io.observe(fig)
})()
