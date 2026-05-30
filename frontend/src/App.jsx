import React, {useCallback, useEffect, useRef, useState} from 'react';
import {
    fetchTransactions,
    fetchStats,
    fetchAudit,
    postReview,
    postFeedback,
} from './api';
import {useKeyboardNav} from './hooks/useKeyboardNav';
import {useFeedbackLoop} from './hooks/useFeedbackLoop';
import TopBar from './components/TopBar';
import Sidebar from './components/Sidebar';
import ReviewPanel from './components/ReviewPanel';
import AuditLog from './components/AuditLog';

const DEFAULT_THRESHOLD = 24;
const POLL_INTERVAL_MS = 5000;

export default function App() {
    const [transactions, setTransactions] = useState([]);
    const [txIndex, setTxIndex] = useState({});
    const [stats, setStats] = useState(null);
    const [audit, setAudit] = useState([]);
    const [selectedId, setSelectedId] = useState(null);
    const [threshold, setThreshold] = useState(DEFAULT_THRESHOLD);
    const [showAudit, setShowAudit] = useState(false);
    const [toast, setToast] = useState(null);
    const [showHelp, setShowHelp] = useState(false);
    const toastTimer = useRef(null);

    const {getAdjustedScore, applyDismiss, undoLast, hasUndo} =
        useFeedbackLoop();

    // ── helpers ──────────────────────────────────────────────────────────────

    const showToast = useCallback((msg) => {
        setToast(msg);
        clearTimeout(toastTimer.current);
        toastTimer.current = setTimeout(() => setToast(null), 3000);
    }, []);

    const loadAll = useCallback(async () => {
        try {
            const [txs, st, aud] = await Promise.all([
                fetchTransactions(),
                fetchStats(),
                fetchAudit(),
            ]);
            setTransactions(txs);
            const idx = {};
            txs.forEach((tx) => {
                idx[tx.transaction_id] = tx;
            });
            setTxIndex(idx);
            setStats(st);
            setAudit(aud);
            // Auto-select first flagged if nothing selected
            setSelectedId((prev) => {
                if (prev && idx[prev]) return prev;
                const first = txs.find(
                    (tx) => tx.fraud_score >= DEFAULT_THRESHOLD,
                );
                return first?.transaction_id || txs[0]?.transaction_id || null;
            });
        } catch (err) {
            console.error('loadAll error:', err);
        }
    }, []);

    useEffect(() => {
        loadAll();
        const id = setInterval(loadAll, POLL_INTERVAL_MS);
        return () => clearInterval(id);
    }, [loadAll]);

    // ── queue (visible IDs, ordered by score) ────────────────────────────────

    const queue = transactions
        .map((tx) => ({
            ...tx,
            display_score: getAdjustedScore(tx.transaction_id, tx.fraud_score),
        }))
        .filter((tx) => tx.display_score >= threshold)
        .sort((a, b) => b.display_score - a.display_score);

    const txIds = queue.map((tx) => tx.transaction_id);

    // ── actions ──────────────────────────────────────────────────────────────

    const advanceSelection = useCallback(() => {
        setSelectedId((prev) => {
            const idx2 = txIds.indexOf(prev);
            if (idx2 < txIds.length - 1) return txIds[idx2 + 1];
            if (idx2 > 0) return txIds[idx2 - 1];
            return txIds[0] || null;
        });
    }, [txIds]);

    const handleAction = useCallback(
        async (action) => {
            if (!selectedId) return;
            const tx = txIndex[selectedId];
            if (!tx) return;
            try {
                await postReview({txId: selectedId, action});
                if (action === 'dismiss') {
                    applyDismiss(tx, transactions);
                    await postFeedback({txId: selectedId, action});
                }
                showToast(
                    action === 'approve'
                        ? '✓ Approved'
                        : action === 'dismiss'
                          ? '✕ Dismissed'
                          : action === 'escalate'
                            ? '↑ Escalated'
                            : action,
                );
                advanceSelection();
                await loadAll();
            } catch (err) {
                showToast(`Error: ${err.message}`);
            }
        },
        [
            selectedId,
            txIndex,
            transactions,
            applyDismiss,
            advanceSelection,
            loadAll,
            showToast,
        ],
    );

    const handleUndo = useCallback(async () => {
        undoLast();
        showToast('↩ Undo applied');
    }, [undoLast, showToast]);

    // ── keyboard navigation ───────────────────────────────────────────────────

    useKeyboardNav({
        txIds,
        selectedId,
        onSelect: setSelectedId,
        onApprove: () => handleAction('approve'),
        onDismiss: () => handleAction('dismiss'),
        onEscalate: () => handleAction('escalate'),
        onUndo: handleUndo,
        onHelp: () => setShowHelp((v) => !v),
    });

    const selectedTx = txIndex[selectedId] || null;

    // ── render ────────────────────────────────────────────────────────────────

    return (
        <div className='flex flex-col h-screen' style={{background: '#0B1221'}}>
            <TopBar
                stats={stats}
                showAudit={showAudit}
                onToggleAudit={() => setShowAudit((v) => !v)}
            />

            <div className='flex flex-1 overflow-hidden'>
                <Sidebar
                    transactions={transactions}
                    selectedId={selectedId}
                    onSelect={setSelectedId}
                    threshold={threshold}
                    onThresholdChange={setThreshold}
                    getAdjustedScore={getAdjustedScore}
                />

                <ReviewPanel
                    transaction={selectedTx}
                    allTransactions={transactions}
                    onApprove={() => handleAction('approve')}
                    onDismiss={() => handleAction('dismiss')}
                    onEscalate={() => handleAction('escalate')}
                    onUndo={handleUndo}
                    hasUndo={hasUndo}
                    toast={toast}
                    getAdjustedScore={getAdjustedScore}
                />

                {showAudit && <AuditLog audit={audit} />}
            </div>

            {/* Keyboard help overlay */}
            {showHelp && (
                <div
                    className='fixed inset-0 z-50 flex items-center justify-center'
                    style={{background: 'rgba(0,0,0,0.7)'}}
                    onClick={() => setShowHelp(false)}
                >
                    <div
                        className='rounded-xl p-6 max-w-sm w-full mx-4'
                        style={{
                            background: '#121D30',
                            border: '1px solid rgba(255,255,255,0.15)',
                        }}
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className='text-white font-semibold mb-4'>
                            Keyboard Shortcuts
                        </div>
                        <table className='w-full text-sm'>
                            <tbody>
                                {[
                                    ['J', 'Next transaction'],
                                    ['K', 'Previous transaction'],
                                    ['A', 'Approve selected'],
                                    ['D', 'Dismiss selected'],
                                    ['E', 'Escalate selected'],
                                    ['Z', 'Undo last action'],
                                    ['?', 'Toggle this help'],
                                ].map(([key, desc]) => (
                                    <tr
                                        key={key}
                                        className='border-b'
                                        style={{
                                            borderColor:
                                                'rgba(255,255,255,0.06)',
                                        }}
                                    >
                                        <td className='py-2 pr-6'>
                                            <kbd
                                                className='inline-block rounded px-2 py-0.5 text-xs font-mono font-bold'
                                                style={{
                                                    background: '#152035',
                                                    color: '#7CB3FF',
                                                    border: '1px solid rgba(255,255,255,0.15)',
                                                }}
                                            >
                                                {key}
                                            </kbd>
                                        </td>
                                        <td
                                            className='py-2'
                                            style={{color: '#C8D0DE'}}
                                        >
                                            {desc}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                        <button
                            className='mt-4 w-full py-2 rounded text-sm'
                            style={{
                                background: 'rgba(255,255,255,0.06)',
                                color: '#8A95A8',
                            }}
                            onClick={() => setShowHelp(false)}
                        >
                            Close (or press ?)
                        </button>
                    </div>
                </div>
            )}
        </div>
    );
}
