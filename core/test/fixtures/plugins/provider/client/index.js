export default function register(k) {
  k.block({ id: 'count', mount(el) { el.textContent = 'provider'; } });
}
