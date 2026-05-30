import {useCallback, useEffect} from 'react';

/**
 * useKeyboardNav — handles J/K/A/D/E/Z/? keyboard shortcuts.
 *
 * @param {object} opts
 * @param {string[]}  opts.txIds       — ordered list of tx_ids in queue
 * @param {string}    opts.selectedId  — currently selected tx_id
 * @param {function}  opts.onSelect    — (txId) => void
 * @param {function}  opts.onApprove   — () => void
 * @param {function}  opts.onDismiss   — () => void
 * @param {function}  opts.onEscalate  — () => void
 * @param {function}  opts.onUndo      — () => void
 * @param {function}  opts.onHelp      — () => void
 */
export function useKeyboardNav({
    txIds,
    selectedId,
    onSelect,
    onApprove,
    onDismiss,
    onEscalate,
    onUndo,
    onHelp,
}) {
    const handler = useCallback(
        (e) => {
            // Don't intercept if typing in an input/textarea
            if (['INPUT', 'TEXTAREA'].includes(e.target.tagName)) return;

            const idx = txIds.indexOf(selectedId);

            switch (e.key.toLowerCase()) {
                case 'j': {
                    const next =
                        idx < txIds.length - 1 ? txIds[idx + 1] : txIds[idx];
                    onSelect(next);
                    break;
                }
                case 'k': {
                    const prev = idx > 0 ? txIds[idx - 1] : txIds[0];
                    onSelect(prev);
                    break;
                }
                case 'a':
                    onApprove();
                    break;
                case 'd':
                    onDismiss();
                    break;
                case 'e':
                    onEscalate();
                    break;
                case 'z':
                    onUndo();
                    break;
                case '?':
                    onHelp();
                    break;
                default:
                    return;
            }
            e.preventDefault();
        },
        [
            txIds,
            selectedId,
            onSelect,
            onApprove,
            onDismiss,
            onEscalate,
            onUndo,
            onHelp,
        ],
    );

    useEffect(() => {
        window.addEventListener('keydown', handler);
        return () => window.removeEventListener('keydown', handler);
    }, [handler]);
}
