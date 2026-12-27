"use client";
import { useEffect, useRef, useState, useCallback } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { displaySpot } from "@/lib/spot";
import { useDebouncedValue } from "@/lib/useDebouncedValue";

type Ticket = {
  id: string;
  code: string;
  plate: string;
  spot: string;
  amountCents: number;
  notes: string | null;
  issuedBy: string;
  citedBy: string | null;
  citedByBadge: string | null;
  officer: { name: string } | null;
  reason: string | null;
  issuedAt: string;
  paidAt: string | null;
  deletedAt: string | null;
  deletedBy: string | null;
  deleteReason: string | null;
  flagged?: boolean;
};

type Officer = {
  id: string;
  name: string;
  badgeNumber: string;
  isActive: boolean;
};

type Stats = {
  totalIssued: number;
  totalUnpaid: number;
  totalCollectedCents: number;
  towCandidates: number;
};

export default function TicketsDashboardPage() {
  const router = useRouter();
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [stats, setStats] = useState<Stats | null>(null);
  const [loading, setLoading] = useState(true);
  const [filterPlate, setFilterPlate] = useState("");
  const [filterStatus, setFilterStatus] = useState<"all" | "paid" | "unpaid">("all");
  const [filterOfficer, setFilterOfficer] = useState("");
  const [showDeleted, setShowDeleted] = useState(false);
  const [officers, setOfficers] = useState<Officer[]>([]);
  const [error, setError] = useState<string | null>(null);

  const [confirmDelete, setConfirmDelete] = useState<Ticket | null>(null);
  const [deleteReason, setDeleteReason] = useState("");
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const plateQuery = useDebouncedValue(filterPlate.trim().toUpperCase());
  const latestRequest = useRef(0);

  const load = useCallback(async () => {
    // Only the newest request may update the page, so a slow response for an
    // earlier filter can't replace the current results.
    const request = ++latestRequest.current;
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (plateQuery) params.set("plate", plateQuery);
      if (filterStatus !== "all") params.set("status", filterStatus);
      if (filterOfficer) params.set("officer", filterOfficer);
      if (showDeleted) params.set("deleted", "true");

      const res = await fetch(`/api/tickets/list?${params.toString()}`, {
        cache: "no-store",
      });

      if (res.status === 401) {
        router.push("/login");
        return;
      }
      const data = await res.json();
      if (request !== latestRequest.current) return;
      if (!res.ok) {
        setError(data.error || "Failed to load tickets");
        return;
      }
      setTickets(data.tickets);
      setStats(data.stats);
    } catch {
      if (request === latestRequest.current) setError("Network error");
    } finally {
      if (request === latestRequest.current) setLoading(false);
    }
  }, [plateQuery, filterStatus, filterOfficer, showDeleted, router]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    async function loadOfficers() {
      try {
        const res = await fetch("/api/admin/officers", { cache: "no-store" });
        if (res.ok) setOfficers((await res.json()).officers);
      } catch {
        // non-fatal; the officer filter just won't list anyone
      }
    }
    void loadOfficers();
  }, []);

  function openDelete(t: Ticket) {
    setDeleteReason("");
    setDeleteError(null);
    setConfirmDelete(t);
  }

  async function deleteTicket(t: Ticket) {
    setDeleteError(null);
    setBusyId(t.id);
    try {
      const res = await fetch(`/api/admin/tickets/${t.id}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: deleteReason.trim() || undefined }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setDeleteError(data.error || "Failed to delete ticket");
        return;
      }
      setConfirmDelete(null);
      await load();
    } catch {
      setDeleteError("Network error");
    } finally {
      setBusyId(null);
    }
  }

  async function restoreTicket(t: Ticket) {
    setError(null);
    setBusyId(t.id);
    try {
      const res = await fetch(`/api/admin/tickets/${t.id}/restore`, { method: "POST" });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(data.error || "Failed to restore ticket");
        return;
      }
      await load();
    } catch {
      setError("Network error");
    } finally {
      setBusyId(null);
    }
  }

  // Full-page spinner on first load only; filtering keeps the page in place.
  if (loading && !stats) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-blue-50 to-silver-100 dark:from-gray-900 dark:to-gray-800 flex items-center justify-center">
        <div className="text-center">
          <svg className="mx-auto h-12 w-12 animate-spin text-blue-600" fill="none" viewBox="0 0 24 24">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
          </svg>
          <p className="mt-4 text-gray-600 dark:text-gray-300">Loading...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-blue-50 to-silver-100 dark:from-gray-900 dark:to-gray-800">
      <main className="container mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
        {/* Header */}
        <div className="mb-8 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-4xl font-bold text-gray-900 dark:text-white">
              Parking Tickets
            </h1>
            <p className="mt-1 text-gray-600 dark:text-gray-300">
              Manage parking violation tickets
            </p>
          </div>
          <div className="flex flex-wrap gap-3">
            <Link
              href="/admin/tickets/new"
              className="rounded-lg bg-red-600 px-6 py-2 font-medium text-white transition-all hover:bg-red-700"
            >
              Issue New Ticket
            </Link>
            <Link
              href="/admin/officers"
              className="rounded-lg border-2 border-silver-300 bg-white px-4 py-2 font-medium text-gray-700 transition-all hover:border-blue-500 dark:border-silver-600 dark:bg-gray-700 dark:text-gray-200"
            >
              Officers
            </Link>
            <Link
              href="/admin/active"
              className="rounded-lg border-2 border-silver-300 bg-white px-4 py-2 font-medium text-gray-700 transition-all hover:border-blue-500 dark:border-silver-600 dark:bg-gray-700 dark:text-gray-200"
            >
              Dashboard
            </Link>
            <Link
              href="/"
              className="rounded-lg bg-blue-600 px-4 py-2 font-medium text-white transition-all hover:bg-blue-700"
            >
              Home
            </Link>
          </div>
        </div>

        {/* Stats */}
        {stats && (
          <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl bg-white p-6 shadow-lg dark:bg-gray-800 border-l-4 border-blue-600">
              <p className="text-sm font-medium text-gray-600 dark:text-gray-400">Total Issued</p>
              <p className="mt-2 text-3xl font-bold text-gray-900 dark:text-white">{stats.totalIssued}</p>
            </div>
            <div className="rounded-xl bg-white p-6 shadow-lg dark:bg-gray-800 border-l-4 border-red-600">
              <p className="text-sm font-medium text-gray-600 dark:text-gray-400">Unpaid</p>
              <p className="mt-2 text-3xl font-bold text-gray-900 dark:text-white">{stats.totalUnpaid}</p>
            </div>
            <div className="rounded-xl bg-white p-6 shadow-lg dark:bg-gray-800 border-l-4 border-amber-500">
              <p className="text-sm font-medium text-gray-600 dark:text-gray-400">Tow Candidates</p>
              <p className="mt-2 text-3xl font-bold text-gray-900 dark:text-white">{stats.towCandidates}</p>
              <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">Repeat plates with unpaid tickets</p>
            </div>
            <div className="rounded-xl bg-white p-6 shadow-lg dark:bg-gray-800 border-l-4 border-green-600">
              <p className="text-sm font-medium text-gray-600 dark:text-gray-400">Total Collected</p>
              <p className="mt-2 text-3xl font-bold text-gray-900 dark:text-white">
                ${(stats.totalCollectedCents / 100).toFixed(2)}
              </p>
            </div>
          </div>
        )}

        {/* Filters */}
        <div className="mb-6 rounded-xl bg-white p-6 shadow-lg dark:bg-gray-800 border border-silver-200 dark:border-silver-700">
          <div className="flex flex-col gap-3 md:flex-row">
            <input
              type="text"
              placeholder="Filter by plate (e.g., ABC)"
              aria-label="Filter by plate"
              value={filterPlate}
              onChange={(e) => setFilterPlate(e.target.value)}
              className="flex-1 rounded-lg border border-silver-300 px-4 py-2 focus:border-blue-500 focus:ring-2 focus:ring-blue-500 dark:border-silver-600 dark:bg-gray-700 dark:text-white"
            />
            <select
              aria-label="Filter by officer"
              value={filterOfficer}
              onChange={(e) => setFilterOfficer(e.target.value)}
              className="rounded-lg border border-silver-300 px-4 py-2 focus:border-blue-500 focus:ring-2 focus:ring-blue-500 dark:border-silver-600 dark:bg-gray-700 dark:text-white"
            >
              <option value="">All Officers</option>
              {officers.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name} (#{o.badgeNumber}){o.isActive ? "" : " — inactive"}
                </option>
              ))}
              <option value="none">No officer / legacy</option>
            </select>
            <select
              aria-label="Filter by payment status"
              value={filterStatus}
              onChange={(e) => setFilterStatus(e.target.value as "all" | "paid" | "unpaid")}
              className="rounded-lg border border-silver-300 px-4 py-2 focus:border-blue-500 focus:ring-2 focus:ring-blue-500 dark:border-silver-600 dark:bg-gray-700 dark:text-white"
            >
              <option value="all">All Tickets</option>
              <option value="unpaid">Unpaid Only</option>
              <option value="paid">Paid Only</option>
            </select>
            <button
              onClick={load}
              disabled={loading}
              className="rounded-lg bg-blue-600 px-6 py-2 font-medium text-white transition-all hover:bg-blue-700 disabled:bg-silver-400"
            >
              {loading ? "Loading..." : "Refresh"}
            </button>
          </div>
          <label className="mt-4 flex w-fit items-center gap-2 text-sm text-gray-600 dark:text-gray-400">
            <input
              type="checkbox"
              checked={showDeleted}
              onChange={(e) => setShowDeleted(e.target.checked)}
              className="rounded border-silver-300 text-blue-600 focus:ring-blue-500"
            />
            Show deleted tickets
          </label>
        </div>

        {/* Error */}
        {error && (
          <div className="mb-6 rounded-lg bg-red-50 p-4 dark:bg-red-900/20 border border-red-200 dark:border-red-800">
            <p className="text-red-800 dark:text-red-400 font-medium">{error}</p>
          </div>
        )}

        {/* Table */}
        <div className="overflow-hidden rounded-xl bg-white shadow-lg dark:bg-gray-800 border border-silver-200 dark:border-silver-700">
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="bg-silver-50 dark:bg-silver-900">
                <tr>
                  <th className="px-6 py-4 text-left text-sm font-semibold text-gray-900 dark:text-white">Ticket #</th>
                  <th className="px-6 py-4 text-left text-sm font-semibold text-gray-900 dark:text-white">Plate</th>
                  <th className="px-6 py-4 text-left text-sm font-semibold text-gray-900 dark:text-white">Spot</th>
                  <th className="px-6 py-4 text-left text-sm font-semibold text-gray-900 dark:text-white">Cited By</th>
                  <th className="px-6 py-4 text-left text-sm font-semibold text-gray-900 dark:text-white">Issued</th>
                  <th className="px-6 py-4 text-left text-sm font-semibold text-gray-900 dark:text-white">Amount</th>
                  <th className="px-6 py-4 text-left text-sm font-semibold text-gray-900 dark:text-white">Status</th>
                  <th className="px-6 py-4 text-left text-sm font-semibold text-gray-900 dark:text-white">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-silver-200 dark:divide-silver-700">
                {tickets.map((t) => (
                  <tr key={t.id} className="hover:bg-silver-50 dark:hover:bg-gray-700/50 transition-colors">
                    <td className="px-6 py-4 font-mono font-bold text-gray-900 dark:text-white">{t.code}</td>
                    <td className="px-6 py-4 font-mono text-sm text-gray-900 dark:text-white">
                      <div className="flex items-center gap-2">
                        <span>{t.plate}</span>
                        {t.flagged && (
                          <span
                            title="Repeat offender with an unpaid ticket — tow candidate"
                            className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800 dark:bg-amber-900 dark:text-amber-300"
                          >
                            🚩 Tow
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-6 py-4 font-medium text-gray-900 dark:text-white">{displaySpot(t.spot)}</td>
                    <td className="px-6 py-4 text-sm text-gray-600 dark:text-gray-400">
                      {t.officer && (
                        <div className="font-medium text-gray-900 dark:text-white">{t.officer.name}</div>
                      )}
                      {t.citedByBadge
                        ? `Badge #${t.citedByBadge}`
                        : t.citedBy
                          ? t.citedBy
                          : <span className="text-silver-400">—</span>}
                    </td>
                    <td className="px-6 py-4 text-sm text-gray-600 dark:text-gray-400">
                      {new Date(t.issuedAt).toLocaleString()}
                    </td>
                    <td className="px-6 py-4 font-semibold text-gray-900 dark:text-white">
                      ${(t.amountCents / 100).toFixed(2)}
                    </td>
                    <td className="px-6 py-4">
                      <span className={`rounded-full px-3 py-1 text-xs font-semibold ${
                        t.paidAt
                          ? "bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-300"
                          : "bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-300"
                      }`}>
                        {t.paidAt ? "Paid" : "Unpaid"}
                      </span>
                      {t.deletedAt && (
                        <div className="mt-2 max-w-56 text-xs text-gray-500 dark:text-gray-400">
                          <p>Deleted {new Date(t.deletedAt).toLocaleString()}</p>
                          {t.deletedBy && <p className="break-words">by {t.deletedBy}</p>}
                          {t.deleteReason && <p className="mt-1 break-words italic">{t.deleteReason}</p>}
                        </div>
                      )}
                    </td>
                    <td className="px-6 py-4">
                      {t.deletedAt ? (
                        <button
                          onClick={() => restoreTicket(t)}
                          disabled={busyId === t.id}
                          className="rounded-lg bg-green-600 px-4 py-1.5 text-sm font-medium text-white transition-all hover:bg-green-700 active:scale-95 disabled:bg-silver-400"
                        >
                          {busyId === t.id ? "Restoring..." : "Restore"}
                        </button>
                      ) : (
                        <div className="flex items-center gap-2">
                          <Link
                            href={`/admin/tickets/${t.id}/print`}
                            className="rounded-lg bg-blue-600 px-4 py-1.5 text-sm font-medium text-white transition-all hover:bg-blue-700 active:scale-95"
                          >
                            Print
                          </Link>
                          {!t.paidAt && (
                            <button
                              onClick={() => openDelete(t)}
                              className="rounded-lg bg-red-600 px-4 py-1.5 text-sm font-medium text-white transition-all hover:bg-red-700 active:scale-95"
                            >
                              Delete
                            </button>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
                {tickets.length === 0 && !loading && !error && (
                  <tr>
                    <td colSpan={8} className="px-6 py-12 text-center text-gray-500 dark:text-gray-400">
                      <svg className="mx-auto mb-3 h-12 w-12 text-silver-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                      </svg>
                      <p className="font-medium">{showDeleted ? "No deleted tickets found" : "No tickets found"}</p>
                      <p className="mt-1 text-sm">
                        {plateQuery || filterOfficer || filterStatus !== "all"
                          ? "Try adjusting your filters"
                          : showDeleted
                            ? "Tickets you delete will be listed here"
                            : "Issue a ticket to get started"}
                      </p>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        {confirmDelete && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="delete-ticket-title"
              className="w-full max-w-md rounded-xl bg-white p-6 shadow-2xl dark:bg-gray-800"
            >
              <h2 id="delete-ticket-title" className="text-xl font-bold text-gray-900 dark:text-white">
                Delete {confirmDelete.code}?
              </h2>
              <p className="mt-2 text-sm text-gray-600 dark:text-gray-300">
                This ${(confirmDelete.amountCents / 100).toFixed(2)} ticket for{" "}
                <span className="font-mono font-bold">{confirmDelete.plate}</span> will no longer be
                payable or count toward tow flags. You can restore it from &ldquo;Show deleted
                tickets&rdquo;.
              </p>
              <label
                htmlFor="delete-reason"
                className="mt-4 block text-sm font-medium text-gray-700 dark:text-gray-300"
              >
                Reason (optional, for records)
              </label>
              <textarea
                id="delete-reason"
                rows={2}
                maxLength={500}
                value={deleteReason}
                onChange={(e) => setDeleteReason(e.target.value)}
                placeholder="e.g. Duplicate of TKT-041"
                className="mt-1 w-full rounded-lg border border-silver-300 px-3 py-2 text-sm focus:border-blue-500 focus:ring-2 focus:ring-blue-500 dark:border-silver-600 dark:bg-gray-700 dark:text-white"
              />
              {deleteError && (
                <p className="mt-3 text-sm font-medium text-red-700 dark:text-red-400">{deleteError}</p>
              )}
              <div className="mt-5 flex justify-end gap-2">
                <button
                  onClick={() => setConfirmDelete(null)}
                  disabled={busyId === confirmDelete.id}
                  className="rounded-lg border border-silver-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 hover:bg-silver-50 dark:border-silver-600 dark:bg-gray-700 dark:text-gray-200 dark:hover:bg-gray-600"
                >
                  Cancel
                </button>
                <button
                  onClick={() => deleteTicket(confirmDelete)}
                  disabled={busyId === confirmDelete.id}
                  className="rounded-lg bg-red-600 px-4 py-2 text-sm font-bold text-white hover:bg-red-700 disabled:bg-silver-400"
                >
                  {busyId === confirmDelete.id ? "Deleting..." : "Delete Ticket"}
                </button>
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
