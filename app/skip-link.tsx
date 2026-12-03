'use client';

/** The first stop of the Tab key: jumps over the menu to the page's content. Hidden until it has focus. */
export const CONTENT_ID = 'contenido';
export function SkipLink() {
  return (
    <a
      className="skip-link"
      href={`#${CONTENT_ID}`}
      onClick={event => {
        // Focus the content without writing «#contenido» into the address, which carries the desk's own state.
        const target = document.getElementById(CONTENT_ID);
        if (!target) return;
        event.preventDefault();
        target.focus();
        target.scrollIntoView({ block: 'start' });
      }}
    >
      Saltar al contenido
    </a>
  );
}
