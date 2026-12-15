import React, { useState } from "react";
import {
  CHANNEL_META,
  type CampaignPackage,
  type CampaignVariantReview,
  type VariantDiffEntry
} from "../../shared/types.js";
import { approveCampaignVariant, updateCampaignVariant } from "../api.js";
import "./campaign.css";

interface Props {
  campaign: CampaignPackage;
  onRefresh: () => Promise<void>;
}

const fields = {
  caption: "Caption",
  linkUrl: "Destination link",
  mediaRef: "Media asset",
  altText: "Alt text"
};

type Notice = { tone: "green" | "amber" | "red"; text: string };
type Draft = Pick<CampaignVariantReview, "variantId" | keyof typeof fields>;

function Difference({ diff }: { diff: VariantDiffEntry }) {
  let prefix = 0;
  while (prefix < diff.before.length && diff.before[prefix] === diff.after[prefix]) prefix++;
  let suffix = 0;
  while (
    suffix < Math.min(diff.before.length, diff.after.length) - prefix &&
    diff.before.at(-1 - suffix) === diff.after.at(-1 - suffix)
  )
    suffix++;
  function render(text: string) {
    if (!text) return <em>Empty</em>;
    const end = text.length - suffix;
    return (
      <>
        {text.slice(0, prefix)}
        <mark>{text.slice(prefix, end)}</mark>
        {text.slice(end)}
      </>
    );
  }
  return (
    <div className="cr-diff">
      <strong>{fields[diff.field]}</strong>
      <div>
        <b>Before</b>
        <span>{render(diff.before)}</span>
      </div>
      <div>
        <b>After</b>
        <span>{render(diff.after)}</span>
      </div>
    </div>
  );
}

export const CampaignReviewTab: React.FC<Props> = ({ campaign, onRefresh }) => {
  const [reviewer, setReviewer] = useState("Maya Lin (Client)");
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const ready = campaign.variants.filter((v) => !v.hasBlockers && v.approvalStatus !== "APPROVED");
  const locked = busy || draft !== null;
  const canApprove = !locked && !!reviewer.trim();
  const { approved, total, needsReapproval } = campaign.summary;

  async function execute(task: () => Promise<Notice | null>) {
    setBusy(true);
    setNotice(null);
    try {
      setNotice(await task());
    } catch (error) {
      setNotice({ tone: "red", text: error instanceof Error ? error.message : "Please retry the review." });
    } finally {
      try {
        await onRefresh();
      } finally {
        setBusy(false);
      }
    }
  }

  function save(v: CampaignVariantReview, patch: Partial<Draft>) {
    return execute(async () => {
      const updated = await updateCampaignVariant({
        ...patch,
        variantId: v.variantId,
        updatedBy: "Jordan (Teammate)"
      });
      setDraft(null);
      if (updated.variantVersion === v.variantVersion) return { tone: "amber", text: "No changes to save." };
      return updated.approvalStatus === "NEEDS_REAPPROVAL"
        ? null
        : {
            tone: "green",
            text: CHANNEL_META[v.channel].label + " saved as v" + updated.variantVersion + "."
          };
    });
  }

  function approve(variants: CampaignVariantReview[], previous = false) {
    return execute(async () => {
      let count = 0;
      for (const v of variants) {
        const res = await approveCampaignVariant({
          variantId: v.variantId,
          expectedVersion: previous ? v.approvedVersion! : v.variantVersion,
          expectedPayloadHash: previous ? v.approvedPayloadHash! : v.payloadHash,
          reviewerName: reviewer.trim()
        });
        if (!res.ok) {
          const detail =
            res.errorCode === "STALE_REVIEW_VERSION"
              ? "Stale approval blocked. " +
                CHANNEL_META[v.channel].label +
                " is now on v" +
                res.variant.variantVersion +
                ". Review the latest changes."
              : res.message;
          return { tone: "red", text: (count ? count + " approved. " : "") + detail };
        }
        count++;
      }
      return {
        tone: "green",
        text:
          count === 1
            ? CHANNEL_META[variants[0].channel].label +
              " v" +
              variants[0].variantVersion +
              " approved by " +
              reviewer.trim() +
              "."
            : count +
              " posts approved by " +
              reviewer.trim() +
              ". Each approval is tied to the exact version reviewed."
      };
    });
  }

  return (
    <section className="cr">
      <div className="screen-head">
        <div>
          <h1 className="screen-title">Campaign review</h1>
          <p className="screen-sub">
            {campaign.name} · May 19 · {approved} of {total} approved
          </p>
        </div>
        <div className="cr-actions">
          <label>
            Reviewer{" "}
            <input
              className="input"
              aria-label="Reviewer name"
              disabled={busy}
              value={reviewer}
              onChange={(e) => setReviewer(e.target.value)}
            />
          </label>
          {ready.length > 1 && needsReapproval === 0 && (
            <button className="btn btn-primary" disabled={!canApprove} onClick={() => approve(ready)}>
              Approve {ready.length} ready posts
            </button>
          )}
        </div>
      </div>

      {notice && (
        <div className={"cr-note cr-" + notice.tone} role="status">
          {notice.text}
        </div>
      )}

      {campaign.variants
        .filter((v) => v.approvalStatus === "NEEDS_REAPPROVAL")
        .map((v) => (
          <div className="cr-review" key={v.variantId}>
            <div className="cr-row">
              <div>
                <h2>
                  {CHANNEL_META[v.channel].label} needs review · v{v.approvedVersion} → v{v.variantVersion}
                </h2>
                <p>
                  {v.updatedBy} edited this post. {approved} of {total} channels remain approved.
                </p>
              </div>
              <div className="cr-actions">
                {v.approvedVersion && v.approvedPayloadHash && (
                  <button className="btn" disabled={!canApprove} onClick={() => approve([v], true)}>
                    Try approval from v{v.approvedVersion}
                  </button>
                )}
                <button
                  className="btn btn-primary"
                  disabled={!canApprove || v.hasBlockers}
                  onClick={() => approve([v])}
                >
                  Approve {CHANNEL_META[v.channel].label} v{v.variantVersion}
                </button>
              </div>
            </div>
            {v.diffsSinceApproval.map((d) => (
              <Difference key={d.field} diff={d} />
            ))}
            {!v.diffsSinceApproval.length && (
              <p>The original content was restored in a new version. Fresh approval is required.</p>
            )}
          </div>
        ))}

      <div className="cr-grid">
        {campaign.variants.map((v) => {
          const meta = CHANNEL_META[v.channel],
            changed = v.approvalStatus === "NEEDS_REAPPROVAL",
            signed = v.approvalStatus === "APPROVED";
          const nextLink = v.linkUrl.includes("utm_campaign=notes2_q2") ? "notes2_updated" : "notes2_q2";
          const editing = draft?.variantId === v.variantId;
          return (
            <article className="cr-post" data-changed={changed} key={v.variantId} aria-label={meta.label}>
              <div className="cr-row">
                <div className="cr-channel">
                  <span style={{ background: meta.color }}>{meta.shortLabel}</span>
                  <div>
                    <strong>{meta.label}</strong>
                    <small>{meta.handle}</small>
                  </div>
                </div>
                <span className={"pill " + (signed ? "pill-green" : changed ? "pill-amber" : "")}>
                  {signed ? "✓ Approved" : changed ? "Edited" : "For review"} v{v.variantVersion}
                </span>
              </div>
              {editing && draft ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void save(v, draft);
                  }}
                >
                  {(Object.keys(fields) as Array<keyof typeof fields>).map((key) => (
                    <label key={key}>
                      {fields[key]}
                      {key === "caption" ? (
                        <textarea
                          className="input"
                          rows={3}
                          value={draft[key]}
                          onChange={(e) => setDraft({ ...draft, [key]: e.target.value })}
                        />
                      ) : (
                        <input
                          className="input"
                          value={draft[key]}
                          onChange={(e) => setDraft({ ...draft, [key]: e.target.value })}
                        />
                      )}
                    </label>
                  ))}
                  <div className="cr-actions">
                    <button className="btn btn-primary" disabled={busy}>
                      Save changes
                    </button>
                    <button type="button" className="btn" disabled={busy} onClick={() => setDraft(null)}>
                      Cancel
                    </button>
                  </div>
                </form>
              ) : (
                <>
                  <p className="cr-copy">{v.caption}</p>
                  {v.linkUrl && <span className="cr-link">{v.linkUrl}</span>}
                  {v.mediaRef && (
                    <span className="cr-asset" title={v.altText}>
                      ▧　{v.mediaRef}
                    </span>
                  )}
                  <div className="cr-checks">
                    {v.preflightFindings.length === 0 && <small>✓ Channel checks passed</small>}
                    {v.preflightFindings.map((f) =>
                      f.severity === "blocker" ? (
                        <p key={f.code} className="cr-red">
                          {f.message}
                        </p>
                      ) : (
                        <details key={f.code}>
                          <summary>Advisory · {fields[f.field]}</summary>
                          <p>{f.message}</p>
                        </details>
                      )
                    )}
                  </div>
                  <div className="cr-actions">
                    <button
                      className="btn btn-sm"
                      disabled={locked}
                      onClick={() => {
                        setNotice(null);
                        setDraft({
                          variantId: v.variantId,
                          caption: v.caption,
                          linkUrl: v.linkUrl,
                          mediaRef: v.mediaRef,
                          altText: v.altText
                        });
                      }}
                    >
                      Edit {meta.label}
                    </button>
                    {!signed && !changed && (
                      <button
                        className="btn btn-sm"
                        disabled={!canApprove || v.hasBlockers}
                        onClick={() => approve([v])}
                      >
                        Approve v{v.variantVersion}
                      </button>
                    )}
                    {v.channel === "linkedin" && (
                      <button
                        className={"btn btn-sm " + (signed ? "btn-primary" : "")}
                        disabled={locked}
                        onClick={() =>
                          save(v, {
                            linkUrl: "https://buffer.example/blog/notes-2-launch?utm_campaign=" + nextLink
                          })
                        }
                      >
                        Change LinkedIn link
                      </button>
                    )}
                  </div>
                </>
              )}
            </article>
          );
        })}
      </div>
      <details className="cr-log">
        <summary>
          <span className="summary-left">Approval history &amp; version hashes</span>
          <small>
            {approved}/{total} approved
          </small>
        </summary>
        {campaign.variants.map((v) => (
          <div key={v.variantId}>
            <strong>{CHANNEL_META[v.channel].label}</strong>
            <p>
              Current v{v.variantVersion} · <code>{v.payloadHash}</code>
            </p>
            {v.approvedVersion && (
              <p>
                Approved v{v.approvedVersion} by {v.approvedBy} · <code>{v.approvedPayloadHash}</code>
              </p>
            )}
            {v.mediaRef && <p>Alt text · {v.altText || "Missing"}</p>}
          </div>
        ))}
      </details>
    </section>
  );
};
