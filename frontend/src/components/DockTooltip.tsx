import { useEffect, useId, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

/** The name of a dock item, beside it while the dock is collapsed. */
const DockTooltip = ({ label, isOpen, disabled = false, children }: { label: string; isOpen: boolean; disabled?: boolean; children: ReactNode }) => {
    const id = useId();
    const [position, setPosition] = useState<{ left: number; top: number } | null>(null);

    useEffect(() => {
        if (!position || isOpen) return;

        const dismiss = () => setPosition(null);
        window.addEventListener('scroll', dismiss, true);
        window.addEventListener('wheel', dismiss, true);
        window.addEventListener('resize', dismiss);
        return () => {
            window.removeEventListener('scroll', dismiss, true);
            window.removeEventListener('wheel', dismiss, true);
            window.removeEventListener('resize', dismiss);
        };
    }, [position, isOpen]);

    const show = (element: HTMLDivElement) => {
        if (isOpen) return;
        const bounds = element.getBoundingClientRect();
        setPosition({ left: bounds.right + 8, top: bounds.top + bounds.height / 2 });
    };

    return (
        <div
            aria-describedby={!isOpen && position ? id : undefined}
            onMouseEnter={(event) => show(event.currentTarget)}
            onMouseLeave={() => setPosition(null)}
            onFocus={(event) => show(event.currentTarget)}
            onBlur={() => setPosition(null)}
            onPointerDown={() => setPosition(null)}
            onContextMenu={() => setPosition(null)}
            onKeyDown={(event) => {
                if (event.key === 'Escape') setPosition(null);
            }}
        >
            {children}
            {!isOpen && !disabled && position && createPortal(
                <div
                    id={id}
                    role="tooltip"
                    className="fixed z-[10000] -translate-y-1/2 rounded border border-white/10 bg-neutral-900 px-3 py-1 text-xs font-semibold text-white shadow-lg pointer-events-none whitespace-nowrap"
                    style={position}
                >
                    {label}
                </div>,
                document.body,
            )}
        </div>
    );
};

export default DockTooltip;
