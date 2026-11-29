"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { CheckCircle2, ShieldCheck } from "lucide-react";

import { ProtectedPlatformLayout } from "@/components/platform/protected-platform-layout";
import { AsyncButton } from "@/components/platform/async-button";
import {
  approvePlatformStandardCommission,
  getPlatformRecordedCommissions,
  type PlatformRecordedCommissionSummary,
  getPlatformMe,
} from "@/lib/platform-api";
import { getStoredPlatformSession } from "@/lib/platform-auth";

const POLICY_ID = "svx_rw_platform_3pct_v1";

const acceptanceOnly =
  process.env.NODE_ENV === "development" &&
  process.env.NEXT_PUBLIC_STORVEX_M6_PLATFORM_ACCEPTANCE === "true";

function exactMoney(value: string) {
  if (!/^(0|[1-9][0-9]*)$/.test(value))
    throw new Error("Invalid recorded amount.");

  return `RWF ${BigInt(value).toLocaleString("en-US")}`;
}

function validateRecordedSummary(
  summary: PlatformRecordedCommissionSummary
) {
  if (
    summary.environment !== "TEST" ||
    summary.currency !== "RWF" ||
    summary.commissionRateBps !== 300 ||
    summary.settlementStatus !== "PENDING" ||
    summary.financialReleaseAuthorized !== false ||
    summary.payoutAuthorized !== false ||
    typeof summary.truncated !== "boolean" ||
    !Array.isArray(summary.records) ||
    summary.records.length > 100 ||
    summary.recordedTransactions !== summary.records.length
  ) throw new Error("Recorded commission evidence unavailable.");

  const seen = new Set<string>();
  let gross = BigInt(0);
  let commission = BigInt(0);

  for (const row of summary.records) {
    const key = `${row.tenantId}:${row.orderId}`;

    if (
      !row.orderId ||
      !row.tenantId ||
      seen.has(key) ||
      row.settlementStatus !== "PENDING"
    ) throw new Error("Invalid recorded transaction.");

    seen.add(key);

    exactMoney(row.gross);
    exactMoney(row.commission);

    const g = BigInt(row.gross);
    const c = BigInt(row.commission);

    if (g <= BigInt(0) || c > g)
      throw new Error("Invalid financial allocation.");

    gross += g;
    commission += c;
  }

  exactMoney(summary.recordedCommission);
  exactMoney(summary.recordedCustomerPayments);

  if (
    commission.toString() !== summary.recordedCommission ||
    gross.toString() !== summary.recordedCustomerPayments
  ) throw new Error("Recorded totals do not reconcile.");

  return summary;
}

export default function PlatformCommissionPage() {
  const [token, setToken] = useState("");
  const [ownerEmail, setOwnerEmail] = useState("");
  const [authorized, setAuthorized] = useState(false);
  const [checking, setChecking] = useState(true);
  const [approving, setApproving] = useState(false);
  const [approved, setApproved] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const [recorded, setRecorded] =
    useState<PlatformRecordedCommissionSummary | null>(null);

  const [recordedLoading, setRecordedLoading] = useState(false);
  const [recordedError, setRecordedError] = useState("");
  const [refreshVersion, setRefreshVersion] = useState(0);


  useEffect(() => {
    let active = true;
    const session = getStoredPlatformSession();

    if (!session?.token) {
      setChecking(false);
      setError("Sign in as Platform Owner to continue.");
      return;
    }

    getPlatformMe(session.token)
      .then((result) => {
        if (!active) return;

        const data = result as unknown as {
          platformUser?: {
            role?: string;
            isActive?: boolean;
            email?: string;
          };
          user?: {
            role?: string;
            isActive?: boolean;
            email?: string;
          };
        };

        const user = data.platformUser || data.user;

        if (
          user?.role !== "PLATFORM_OWNER" ||
          user?.isActive !== true
        ) {
          setError("Only an active Platform Owner can approve this policy.");
          return;
        }

        setToken(session.token);
        setOwnerEmail(user.email || "");
        setAuthorized(true);
      })
      .catch(() => {
        if (active) {
          setError("Platform session verification failed. Sign in again.");
        }
      })
      .finally(() => {
        if (active) setChecking(false);
      });

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!authorized || !token || !acceptanceOnly) return;

    let active = true;

    setRecorded(null);
    setRecordedLoading(true);
    setRecordedError("");

    getPlatformRecordedCommissions(token)
      .then(validateRecordedSummary)
      .then(result => {
        if (active) setRecorded(result);
      })
      .catch(() => {
        if (active) {
          setRecorded(null);
          setRecordedError(
            "Recorded commissions could not be verified. Refresh or sign in again."
          );
        }
      })
      .finally(() => {
        if (active) setRecordedLoading(false);
      });

    return () => { active = false; };
  }, [authorized, token, refreshVersion]);

  async function approve() {
    if (acceptanceOnly) return;

    if (!authorized || !token || approving || approved) return;

    const confirmed = window.confirm(
      "Approve STORVEX's standard 3% commission for Rwanda/RWF? " +
      "This is a real, audited Platform Owner approval."
    );
    if (!confirmed) return;

    setApproving(true);
    setError("");
    setMessage("");

    try {
      const result = await approvePlatformStandardCommission(token);

      if (
        result.policyId !== POLICY_ID ||
        result.scope !== "PLATFORM" ||
        result.countryCode !== "RW" ||
        result.currency !== "RWF" ||
        result.rateBps !== 300 ||
        result.status !== "APPROVED"
      ) {
        throw new Error("Unexpected approval response. Verify the audit.");
      }

      setApproved(true);
      setMessage("The standard 3% commission was approved successfully.");
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Commission approval could not be completed."
      );
    } finally {
      setApproving(false);
    }
  }

  return (
    <ProtectedPlatformLayout>
      <div className="mx-auto max-w-7xl space-y-5 sm:space-y-6">
        <div>
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">
            Marketplace Commissions
          </h1>
          <p className="mt-2 text-sm leading-6 platform-muted">
            Track marketplace commissions, customer payments and settlement status.
          </p>
        </div>

        {acceptanceOnly && authorized && (
          <section className="platform-card rounded-2xl p-5 sm:p-6">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <h2 className="text-xl font-bold tracking-tight">
                  Recorded commissions
                </h2>
                <p className="mt-1 text-sm platform-muted">
                  TEST environment / Rwanda / RWF
                </p>
              </div>

              <AsyncButton
                type="button"
                variant="secondary"
                isLoading={recordedLoading}
                onClick={() => setRefreshVersion(v => v + 1)}
              >
                Refresh
              </AsyncButton>
            </div>

            {recordedLoading && (
              <div
                role="status"
                aria-label="Loading recorded commissions"
                className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-4"
              >
                {[0, 1, 2, 3].map(i => (
                  <div
                    key={i}
                    className="h-24 animate-pulse motion-reduce:animate-none rounded-xl bg-[var(--platform-surface-soft)]"
                  />
                ))}
              </div>
            )}

            {recordedError && (
              <p role="alert" className="mt-4 text-sm font-medium text-red-600">
                {recordedError}
              </p>
            )}

            {recorded && (
              <>
                <div className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                  {[
                    ["Recorded commissions", exactMoney(recorded.recordedCommission)],
                    ["Customer payments", exactMoney(recorded.recordedCustomerPayments)],
                    ["Commission rate", "3%"],
                    ["Recorded transactions", String(recorded.recordedTransactions)]
                  ].map(([label, value]) => (
                    <div
                      key={label}
                      className="min-w-0 rounded-xl border border-[var(--platform-border)] p-4"
                    >
                      <p className="text-sm platform-muted">{label}</p>
                      <p className="mt-2 break-words text-xl font-bold tabular-nums">
                        {value}
                      </p>
                    </div>
                  ))}
                </div>

                <div className="mt-5 border-t border-[var(--platform-border)] pt-5">
                  <h3 className="text-sm font-bold">Recorded transactions</h3>

                  {recorded.records.length === 0 && (
                    <p className="mt-3 text-sm platform-muted">
                      No recorded commissions available.
                    </p>
                  )}

                  {recorded.records.length > 0 && (
                    <div className="mt-3 overflow-hidden rounded-xl border border-[var(--platform-border)]">
                      <div className="hidden grid-cols-3 gap-4 border-b border-[var(--platform-border)] bg-[var(--platform-surface-soft)] px-4 py-3 text-xs font-semibold platform-muted sm:grid">
                        <span>Customer payment</span>
                        <span>Commission</span>
                        <span>Settlement</span>
                      </div>

                      {recorded.records.map(row => (
                        <div
                          key={`${row.tenantId}:${row.orderId}`}
                          className="grid gap-3 border-b border-[var(--platform-border)] p-4 last:border-b-0 sm:grid-cols-3 sm:items-center"
                        >
                          <div className="min-w-0">
                            <p className="text-xs platform-muted sm:hidden">
                              Customer payment
                            </p>
                            <p className="break-words text-sm font-semibold tabular-nums">
                              {exactMoney(row.gross)}
                            </p>
                          </div>

                          <div className="min-w-0">
                            <p className="text-xs platform-muted sm:hidden">
                              Commission
                            </p>
                            <p className="break-words text-sm font-bold tabular-nums">
                              {exactMoney(row.commission)}
                            </p>
                          </div>

                          <div>
                            <p className="text-xs platform-muted sm:hidden">
                              Settlement
                            </p>
                            <p className="text-sm font-medium">
                              Pending settlement
                            </p>
                          </div>

                          <details className="min-w-0 sm:col-span-3">
                            <summary className="cursor-pointer text-xs platform-muted">
                              Transaction reference
                            </summary>
                            <p className="mt-2 break-all text-xs platform-muted">
                              {row.orderId}
                            </p>
                          </details>
                        </div>
                      ))}
                    </div>
                  )}

                  <p className="mt-3 text-xs platform-muted">
                    {recorded.recordedTransactions} recorded{" "}
                    {recorded.recordedTransactions === 1
                      ? "transaction"
                      : "transactions"}
                  </p>
                </div>

                {recorded.truncated && (
                  <p role="status" className="mt-4 text-sm platform-muted">
                    Results are limited to the returned records.
                    These totals do not represent all platform transactions.
                  </p>
                )}

                <p className="mt-4 text-xs leading-5 platform-muted">
                  Recorded commissions are not settled revenue.
                  Financial release and seller payouts are not authorized.
                </p>
              </>
            )}
          </section>
        )}

        <section className="platform-card rounded-2xl p-5 sm:p-6">
          <h2 className="mb-4 text-lg font-bold">Commission policy</h2>
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="text-sm font-semibold platform-muted">
                Rwanda / RWF
              </p>
              <p className="mt-2 text-2xl font-bold tabular-nums">3%</p>
              <p className="mt-3 text-sm platform-muted">
                Applied to the product subtotal, excluding delivery.
              </p>
            </div>

            <span className="inline-flex items-center gap-2 rounded-lg border border-[var(--platform-border)] px-3 py-2 text-sm font-semibold">
              {approved ? (
                <CheckCircle2 className="h-4 w-4" />
              ) : (
                <ShieldCheck className="h-4 w-4" />
              )}
              {approved ? "Approved this session" : "Approval status not loaded"}
            </span>
          </div>

          <div className="mt-6 border-t border-[var(--platform-border)] pt-5 text-sm">
            <p><strong>Legal merchant:</strong> RURAXIS LTD</p>
            <p className="mt-2">
              <strong>Processing fees:</strong> Seller-borne,
              based on verified Flutterwave fees.
            </p>
          </div>
        </section>


        {!acceptanceOnly && (
        <section className="platform-card rounded-2xl p-6">
          <h2 className="text-lg font-bold">Platform Owner approval</h2>

          {checking ? (
            <p className="mt-3 text-sm platform-muted">
              Verifying your Platform Owner session…
            </p>
          ) : authorized ? (
            <>
              <p className="mt-3 text-sm platform-muted">
                Signed in as {ownerEmail}.
                Approval is recorded by the protected backend.
              </p>

              {!approved && !acceptanceOnly && (
                <div className="mt-5">
                  <AsyncButton
                    type="button"
                    isLoading={approving}
                    onClick={approve}
                  >
                    Approve standard 3% commission
                  </AsyncButton>
                </div>
              )}
            </>
          ) : (
            <Link
              href="/login"
              className="mt-4 inline-block font-semibold text-[var(--platform-primary)]"
            >
              Go to Platform sign-in
            </Link>
          )}

          {error && (
            <p role="alert" className="mt-4 text-sm font-semibold text-red-600">
              {error}
            </p>
          )}

          {message && (
            <p role="status" className="mt-4 text-sm font-semibold">
              {message}
            </p>
          )}

          <p className="mt-5 text-xs platform-muted">
            Policy approval does not activate live payments or payouts.
          </p>
        </section>
        )}
      </div>
    </ProtectedPlatformLayout>
  );
}
