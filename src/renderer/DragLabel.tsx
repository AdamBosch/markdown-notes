import { useEffect, useRef } from 'react';

const MAX_NAMES = 3;

/** Takes the place of the system's drag picture, which cannot change on the way and is missing on some Linux desktops. */
export const noDragImage = new Image();
noDragImage.src = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

interface Props {
  names: string[];
  /** The folder that a drop would move to, or null where a drop does nothing. */
  target: string | null;
  /** Called while the pointer is over anything but the file tree. */
  leftTree(): void;
}

/** Follows the pointer during a drag, and says what is being moved and where to. */
export function DragLabel({ names, target, leftTree }: Props) {
  const label = useRef<HTMLDivElement>(null);
  const left = useRef(leftTree);
  left.current = leftTree;

  useEffect(() => {
    const { style } = label.current!;
    const follow = (event: DragEvent) => {
      const { offsetWidth, offsetHeight } = label.current!;
      const x = Math.min(event.clientX + 14, innerWidth - offsetWidth - 4);
      const y = Math.min(event.clientY + 12, innerHeight - offsetHeight - 4);
      style.transform = `translate(${x}px, ${y}px)`;
      style.visibility = 'visible';
      if (!(event.target as Element).closest?.('.tree')) left.current();
    };
    const leave = (event: DragEvent) => {
      // Without a next element, the pointer has left the window.
      if (event.relatedTarget) return;
      style.visibility = 'hidden';
      left.current();
    };
    // Captured, because the elements that accept a drop stop the event.
    document.addEventListener('dragover', follow, true);
    document.addEventListener('dragleave', leave, true);
    return () => {
      document.removeEventListener('dragover', follow, true);
      document.removeEventListener('dragleave', leave, true);
    };
  }, []);

  const shown = names.length > MAX_NAMES ? names.slice(0, MAX_NAMES - 1) : names;
  return (
    <div ref={label} className="drag-label" style={{ visibility: 'hidden' }}>
      {shown.map((name, index) => (
        <div key={index}>{name}</div>
      ))}
      {shown.length < names.length && <div className="more">and {names.length - shown.length} more</div>}
      {target !== null && <div className="target">Move to {target}</div>}
    </div>
  );
}
