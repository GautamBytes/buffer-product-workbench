import React, { useState } from "react";
import {
  CHANNEL_META,
  type ApproveVariantResult,
  type CampaignPackage,
  type CampaignVariantReview
} from "../../shared/types.js";
import { approveCampaignVariant, updateCampaignVariant } from "../api.js";

interface Props {
  campaign: CampaignPackage;
  onRefresh: () => Promise<void>;
}

const RenderedSyntheticPost: React.FC<{ variant: CampaignVariantReview }> = ({ variant }) => {
  const meta = CHANNEL_META[variant.channel];
  return (
    <div className="rendered-post-preview" aria-label={`${meta.label} rendered post preview`}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <div style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
          <span className="ch-dot" style={{ background: meta.color }}>
            {meta.shortLabel}
          </span>
          <div>
            <div style={{ fontWeight: 600, fontSize: 13 }}>{meta.handle}</div>
            <div style={{ fontSize: 11.5, color: "var(--muted)" }}>
              Scheduled Tue May 19 · 09:00 UTC · Synthetic preview
            </div>
          </div>
        </div>
        <span className="pill">v{variant.variantVersion}</span>
      </div>

      <div style={{ fontSize: 13.5, color: "var(--text)", lineHeight: 1.5 }}>{variant.caption}</div>

      {variant.linkUrl && <div className="preview-link-chip">{variant.linkUrl}</div>}

      {variant.mediaRef && (
        <div className="preview-media-box">
          <div>
            <div style={{ fontWeight: 600, color: "var(--text)" }}>{variant.mediaRef}</div>
            <div style={{ fontSize: 11.5, color: "var(--muted)", marginTop: 2 }}>
              Alt: {variant.altText || "No alt text provided"}
            </div>
          </div>
          <span className="pill">Media asset</span>
        </div>
      )}
    </div>
  );
};

export const CampaignReviewTab: React.FC<Props> = ({ campaign, onRefresh }) => {
  const [reviewerName, setReviewerName] = useState("Maya Lin (Client)");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [editingVariantId, setEditingVariantId] = useState<string | null>(null);
  const [draftCaption, setDraftCaption] = useState("");
  const [draftLink, setDraftLink] = useState("");
  const [draftMedia, setDraftMedia] = useState("");
  const [draftAlt, setDraftAlt] = useState("");
  const [notice, setNotice] = useState<{ kind: "green" | "amber" | "red"; text: string } | null>(
    null
  );
  const [staleSnapshot, setStaleSnapshot] = useState<{
    variantId: string;
    version: number;
    hash: string;
  } | null>(null);

  const changedVariants = campaign.variants.filter(
    (v) => v.approvalStatus === "NEEDS_REAPPROVAL"
  );
  const stillApprovedVariants = campaign.variants.filter(
    (v) => v.approvalStatus === "APPROVED"
  );
  const focusReapprovalMode = changedVariants.length > 0;

  const openEditor = (v: CampaignVariantReview) => {
    setEditingVariantId(v.variantId);
    setDraftCaption(v.caption);
    setDraftLink(v.linkUrl);
    setDraftMedia(v.mediaRef);
    setDraftAlt(v.altText);
  };

  const handleSaveVariant = async (v: CampaignVariantReview, e: React.FormEvent) => {
    e.preventDefault();
    setBusyId(v.variantId);
    setNotice(null);
    setStaleSnapshot({
      variantId: v.variantId,
      version: v.variantVersion,
      hash: v.payloadHash
    });
    try {
      const updated = await updateCampaignVariant({
        variantId: v.variantId,
        caption: draftCaption,
        linkUrl: draftLink,
        mediaRef: draftMedia,
        altText: draftAlt,
        updatedBy: "Jordan (Teammate)"
      });
      setEditingVariantId(null);
      await onRefresh();
      setNotice({
        kind: "amber",
        text: `${CHANNEL_META[updated.channel].label} updated to v${updated.variantVersion}. Only ${CHANNEL_META[updated.channel].label} needs re-approval; other channels keep their sign-off.`
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleQuickLinkedInLinkEdit = async (v: CampaignVariantReview) => {
    setBusyId(v.variantId);
    setNotice(null);
    setStaleSnapshot({
      variantId: v.variantId,
      version: v.variantVersion,
      hash: v.payloadHash
    });
    try {
      const nextLink = v.linkUrl.includes("utm_campaign=notes2_q2")
        ? "https://buffer.example/blog/notes-2-launch?utm_campaign=notes2_updated"
        : "https://buffer.example/blog/notes-2-launch?utm_campaign=notes2_q2";
      const updated = await updateCampaignVariant({
        variantId: v.variantId,
        linkUrl: nextLink,
        updatedBy: "Jordan (Teammate)"
      });
      await onRefresh();
      setNotice({
        kind: "amber",
        text: `LinkedIn destination link changed -> LinkedIn moved to v${updated.variantVersion} (Needs Re-Approval). Instagram and Threads kept their original approvals.`
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleApprove = async (
    v: CampaignVariantReview,
    overrideVersion?: number,
    overrideHash?: string
  ) => {
    setBusyId(v.variantId);
    setNotice(null);
    try {
      const res: ApproveVariantResult = await approveCampaignVariant({
        variantId: v.variantId,
        expectedVersion: overrideVersion ?? v.variantVersion,
        expectedPayloadHash: overrideHash ?? v.payloadHash,
        reviewerName
      });
      await onRefresh();
      if (res.ok) {
        if (staleSnapshot?.variantId === v.variantId && !overrideVersion) {
          setStaleSnapshot(null);
        }
        setNotice({ kind: "green", text: res.message });
      } else {
        setNotice({ kind: "red", text: res.message });
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleApproveAll = async () => {
    setBusyId("all");
    setNotice(null);
    try {
      let approvedCount = 0;
      for (const v of campaign.variants) {
        if (v.approvalStatus !== "APPROVED" && !v.hasBlockers) {
          const res = await approveCampaignVariant({
            variantId: v.variantId,
            expectedVersion: v.variantVersion,
            expectedPayloadHash: v.payloadHash,
            reviewerName
          });
          if (res.ok) approvedCount += 1;
        }
      }
      await onRefresh();
      setNotice({
        kind: "green",
        text: `Approved ${approvedCount} channel variant(s) bound to their exact reviewed content.`
      });
    } finally {
      setBusyId(null);
    }
  };

  const renderPreflight = (v: CampaignVariantReview) => {
    const blockers = v.preflightFindings.filter((f) => f.severity === "blocker");
    const warnings = v.preflightFindings.filter((f) => f.severity === "warning");
    if (blockers.length === 0 && warnings.length === 0) {
      return (
        <div style={{ fontSize: 12.5, color: "var(--green-text)", fontWeight: 500 }}>
          ✓ Preflight clear — no publish blockers
        </div>
      );
    }
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        {blockers.map((b) => (
          <div key={b.code} className="blocker-box">
            <strong>Publish blocker:</strong> {b.message}
          </div>
        ))}
        {warnings.map((w) => (
          <div key={w.code} className="advisory-note">
            <strong>Advisory note:</strong> {w.message}
          </div>
        ))}
      </div>
    );
  };

  const renderEditForm = (v: CampaignVariantReview) => (
    <form onSubmit={(e) => handleSaveVariant(v, e)}>
      <div className="field-group">
        <label className="field-label">Caption</label>
        <textarea
          className="input"
          rows={3}
          value={draftCaption}
          onChange={(e) => setDraftCaption(e.target.value)}
        />
      </div>
      <div className="field-group">
        <label className="field-label">Destination Link</label>
        <input
          className="input"
          value={draftLink}
          onChange={(e) => setDraftLink(e.target.value)}
        />
      </div>
      <div className="field-group">
        <label className="field-label">Media Asset</label>
        <input
          className="input"
          value={draftMedia}
          onChange={(e) => setDraftMedia(e.target.value)}
        />
      </div>
      <div className="field-group">
        <label className="field-label">Alt Text</label>
        <input
          className="input"
          value={draftAlt}
          onChange={(e) => setDraftAlt(e.target.value)}
        />
      </div>
      <div className="controls-row">
        <button type="submit" className="btn btn-primary btn-sm" disabled={busyId !== null}>
          Save Variant
        </button>
        <button
          type="button"
          className="btn btn-quiet btn-sm"
          onClick={() => setEditingVariantId(null)}
        >
          Cancel
        </button>
      </div>
    </form>
  );

  return (
    <>
      <div className="screen-head">
        <div>
          <h1 className="screen-title">Campaign Review · {campaign.name}</h1>
          <p className="screen-sub">
            Approvals are bound to each channel&apos;s exact reviewed content. Editing one channel
            reopens only that channel.
          </p>
        </div>
        <div className="controls-row">
          <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12.5 }}>
            <span className="field-label">Client reviewer:</span>
            <input
              aria-label="Reviewer name"
              className="input"
              style={{ width: 155, padding: "5px 10px" }}
              value={reviewerName}
              onChange={(e) => setReviewerName(e.target.value)}
            />
          </label>
          {!focusReapprovalMode && campaign.summary.approved < campaign.summary.total && (
            <button
              type="button"
              className="btn btn-primary"
              disabled={busyId !== null}
              onClick={handleApproveAll}
            >
              Approve All Ready ({campaign.summary.total - campaign.summary.approved})
            </button>
          )}
        </div>
      </div>

      {notice && (
        <div
          className={`banner ${
            notice.kind === "green"
              ? "banner-green"
              : notice.kind === "amber"
                ? "banner-amber"
                : "banner-red"
          }`}
          role="status"
        >
          <div style={{ fontSize: 13 }}>{notice.text}</div>
        </div>
      )}

      {focusReapprovalMode ? (
        <>
          {/* Focused re-approval hero: changed variant + diff + rendered preview FIRST */}
          {changedVariants.map((v) => {
            const meta = CHANNEL_META[v.channel];
            const isEditing = editingVariantId === v.variantId;
            const canTestStale =
              staleSnapshot &&
              staleSnapshot.variantId === v.variantId &&
              staleSnapshot.hash !== v.payloadHash;

            return (
              <div key={v.variantId} className="reapproval-hero">
                <div
                  style={{
                    display: "flex",
                    alignItems: "flex-start",
                    justifyContent: "space-between",
                    gap: 12,
                    flexWrap: "wrap"
                  }}
                >
                  <div>
                    <div style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                      <span className="pill pill-amber">Needs Re-Approval</span>
                      <span style={{ fontSize: 12.5, color: "var(--muted)" }}>
                        Only {meta.label} changed since sign-off · {stillApprovedVariants.length} of{" "}
                        {campaign.summary.total} channels remain approved
                      </span>
                    </div>
                    <h2 className="decision-headline" style={{ marginTop: 6 }}>
                      Review {meta.label} update (v{v.approvedVersion} → v{v.variantVersion})
                    </h2>
                  </div>
                  <div className="controls-row">
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={busyId !== null || v.hasBlockers}
                      onClick={() => handleApprove(v)}
                    >
                      Approve {meta.label} v{v.variantVersion}
                    </button>
                  </div>
                </div>

                <div className="reapproval-split">
                  {/* Left: Exact diff, preflight distinction, secondary controls */}
                  <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                    {v.diffsSinceApproval.length > 0 && (
                      <div className="diff-box">
                        <div style={{ fontWeight: 600, color: "var(--amber-text)", marginBottom: 6 }}>
                          Exact change since client sign-off
                        </div>
                        {v.diffsSinceApproval.map((d) => (
                          <div key={d.field} style={{ marginBottom: 6 }}>
                            <div style={{ fontWeight: 600, fontSize: 12, marginBottom: 3 }}>
                              {d.label}
                            </div>
                            <div>
                              <span className="diff-del">{d.before || "(empty)"}</span>
                            </div>
                            <div style={{ marginTop: 4 }}>
                              <span className="diff-add">{d.after || "(empty)"}</span>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    {isEditing && renderEditForm(v)}

                    {renderPreflight(v)}

                    <div className="controls-row">
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={busyId !== null}
                        onClick={() => openEditor(v)}
                      >
                        Edit Copy / Link
                      </button>
                      {canTestStale && staleSnapshot && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          disabled={busyId !== null}
                          onClick={() =>
                            handleApprove(v, staleSnapshot.version, staleSnapshot.hash)
                          }
                        >
                          Try Stale Approve (v{staleSnapshot.version})
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Right: Rendered synthetic post preview */}
                  <RenderedSyntheticPost variant={v} />
                </div>
              </div>
            );
          })}

          {/* Compact summary of the still-approved channels, full content on demand */}
          {stillApprovedVariants.length > 0 && (
            <div className="approved-summary-grid">
              {stillApprovedVariants.map((v) => {
                const meta = CHANNEL_META[v.channel];
                return (
                  <div key={v.variantId} className="card" style={{ padding: "13px 15px" }}>
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 8,
                        marginBottom: 6
                      }}
                    >
                      <div style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                        <span className="ch-dot" style={{ background: meta.color }}>
                          {meta.shortLabel}
                        </span>
                        <strong style={{ fontSize: 14 }}>{meta.label}</strong>
                      </div>
                      <span className="pill pill-green">Approved v{v.approvedVersion}</span>
                    </div>
                    <div
                      style={{
                        fontSize: 12.5,
                        color: "var(--text-secondary)",
                        marginBottom: 8
                      }}
                    >
                      {v.caption.length > 110 ? `${v.caption.slice(0, 110)}…` : v.caption}
                    </div>
                    <details>
                      <summary>
                        <span className="summary-left">View approved {meta.label} content</span>
                        <span style={{ fontSize: 11.5, color: "var(--muted)" }}>
                          Signed off by {v.approvedBy}
                        </span>
                      </summary>
                      <div className="details-body" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                        <RenderedSyntheticPost variant={v} />
                        {renderPreflight(v)}
                        <button
                          type="button"
                          className="btn btn-sm"
                          style={{ alignSelf: "flex-start" }}
                          onClick={() => openEditor(v)}
                        >
                          Edit {meta.label}
                        </button>
                      </div>
                    </details>
                  </div>
                );
              })}
            </div>
          )}
        </>
      ) : (
        /* Standard 3-channel grid when no single variant needs re-approval */
        <div className="variant-grid">
          {campaign.variants.map((v) => {
            const meta = CHANNEL_META[v.channel];
            const isEditing = editingVariantId === v.variantId;
            return (
              <div key={v.variantId} className="variant-card">
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8
                  }}
                >
                  <div style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                    <span className="ch-dot" style={{ background: meta.color }}>
                      {meta.shortLabel}
                    </span>
                    <strong style={{ fontSize: 14.5 }}>{meta.label}</strong>
                  </div>
                  <span
                    className={`pill ${v.approvalStatus === "APPROVED" ? "pill-green" : ""}`}
                  >
                    {v.approvalStatus === "APPROVED"
                      ? `Approved v${v.approvedVersion}`
                      : "Pending review"}
                  </span>
                </div>

                {!isEditing ? (
                  <RenderedSyntheticPost variant={v} />
                ) : (
                  renderEditForm(v)
                )}

                {renderPreflight(v)}

                <div
                  className="controls-row"
                  style={{ marginTop: "auto", paddingTop: 8, borderTop: "1px solid var(--border)" }}
                >
                  {v.approvalStatus !== "APPROVED" && (
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={busyId !== null || v.hasBlockers}
                      onClick={() => handleApprove(v)}
                    >
                      Approve v{v.variantVersion}
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={busyId !== null}
                    onClick={() => openEditor(v)}
                  >
                    Edit Copy / Link
                  </button>
                  {v.channel === "linkedin" && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={busyId !== null}
                      onClick={() => handleQuickLinkedInLinkEdit(v)}
                    >
                      Simulate Link Edit
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Payload hashes & audit trail behind disclosure */}
      <details>
        <summary>
          <span className="summary-left">Version hashes &amp; approval audit trail</span>
          <span className="mono" style={{ color: "var(--muted)" }}>
            {campaign.summary.approved}/{campaign.summary.total} approved · Launch Tue May 19
          </span>
        </summary>
        <div className="details-body">
          <table className="data-table">
            <thead>
              <tr>
                <th>Channel</th>
                <th>Current Version &amp; Hash</th>
                <th>Approved Version &amp; Hash</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {campaign.variants.map((v) => (
                <tr key={v.variantId}>
                  <td>
                    <strong>{CHANNEL_META[v.channel].label}</strong>
                  </td>
                  <td className="mono">
                    v{v.variantVersion} · {v.payloadHash}
                  </td>
                  <td className="mono">
                    {v.approvedVersion && v.approvedPayloadHash
                      ? `v${v.approvedVersion} · ${v.approvedPayloadHash} (${v.approvedBy})`
                      : "Not yet approved"}
                  </td>
                  <td>{v.approvalStatus}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </>
  );
};
