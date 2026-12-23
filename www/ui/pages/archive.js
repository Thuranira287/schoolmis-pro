
import {
  archiveStudentsByGrade, listArchivedStudents, restoreArchivedStudent,
  canArchiveStudents, promoteStudentsByGrade, canPromoteStudents
} from "../../modules/archive.js";
import { showToast, renderTable } from "../components.js";
import { sanitize } from "../../security/sanitize.js";
import { classLabel } from "../../core/curriculum.js";

export async function renderArchivePage(user) {
  const page = document.createElement("div");
  page.className = "page";
  page.innerHTML = `<h2>Student Archive &amp; Promotion</h2>
    <p class="hint"><strong>Archive</strong> = completed school or transferred (blocks student portal).
    <strong>Promote</strong> = move to the next grade only (still active learners).</p>`;

  if (canPromoteStudents(user)) {
    const promoteForm = document.createElement("form");
    promoteForm.className = "inline-form settings-card";
    promoteForm.innerHTML = `
      <h3>Promote to next grade</h3>
      <label><span class="field-label">Current grade</span>
        <select name="fromGrade" required>
          <option value="">Select</option>
          ${[1,2,3,4,5,6,7,8,9,10,11].map(g => `<option value="${g}">Grade ${g}</option>`).join("")}
        </select></label>
      <label><span class="field-label">Stream (optional)</span>
        <input name="stream" placeholder="e.g. East"></label>
      <label><span class="field-label">Promote to</span>
        <select name="toGrade">
          <option value="">Next grade (+1)</option>
          ${[2,3,4,5,6,7,8,9,10,11,12].map(g => `<option value="${g}">Grade ${g}</option>`).join("")}
        </select></label>
      <button type="submit" class="btn-primary">Promote matching learners</button>`;
    promoteForm.onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(promoteForm);
      const fromGrade = fd.get("fromGrade");
      const stream = String(fd.get("stream") || "").trim();
      const toGrade = fd.get("toGrade") || "";
      const target = toGrade || String(Number(fromGrade) + 1);
      if (!confirm(`Promote Grade ${fromGrade}${stream ? " · " + stream : ""} → Grade ${target}?`)) return;
      try {
        const updated = await promoteStudentsByGrade(user, { fromGrade, stream, toGrade: toGrade || null });
        showToast(`Promoted ${updated.length} learner(s)`, "success");
      } catch (err) { showToast(err.message, "danger"); }
    };
    page.appendChild(promoteForm);
  }

  if (canArchiveStudents(user)) {
    const form = document.createElement("form");
    form.className = "inline-form settings-card";
    form.innerHTML = `
      <h3>Archive a grade / stream</h3>
      <label><span class="field-label">Grade</span>
        <select name="grade" required>
          <option value="">Select grade</option>
          ${[1,2,3,4,5,6,7,8,9,10,11,12].map(g => `<option value="${g}">Grade ${g}</option>`).join("")}
        </select></label>
      <label><span class="field-label">Stream (optional)</span>
        <input name="stream" placeholder="e.g. East — leave blank for whole grade"></label>
      <label><span class="field-label">Reason</span>
        <select name="reason">
          <option value="graduated">Completed school / graduated</option>
          <option value="transferred">Transferred</option>
          <option value="other">Other</option>
        </select></label>
      <label class="full-width"><span class="field-label">Note (optional)</span>
        <input name="note" placeholder="e.g. End of 2026 cohort"></label>
      <button type="submit" class="btn-primary">Move matching learners to archive</button>`;
    form.onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(form);
      const grade = fd.get("grade");
      const stream = String(fd.get("stream") || "").trim();
      if (!confirm(`Archive all active learners in Grade ${grade}${stream ? " · " + stream : ""}? They leave the live register and cannot use the student portal.`)) return;
      try {
        const archived = await archiveStudentsByGrade(user, {
          grade, stream, reason: fd.get("reason"), note: fd.get("note")
        });
        showToast(`Archived ${archived.length} learner(s)`, "success");
        await refresh();
      } catch (err) { showToast(err.message, "danger"); }
    };
    page.appendChild(form);
  }

  const listHost = document.createElement("div");
  page.appendChild(listHost);

  async function refresh() {
    listHost.innerHTML = "<p class=\"loading\">Loading archive…</p>";
    try {
      const rows = await listArchivedStudents(user);
      listHost.innerHTML = "";
      const h = document.createElement("h3");
      h.textContent = `Archived learners (${rows.length})`;
      listHost.appendChild(h);
      if (!rows.length) {
        listHost.appendChild(Object.assign(document.createElement("p"), { className: "hint", textContent: "No archived learners yet." }));
        return;
      }
      // renderTable
      const columns = [
        { key: "admNo", label: "Adm No" },
        { label: "Name", render: r => `${sanitize(r.firstName || "")} ${sanitize(r.lastName || "")}` },
        { label: "Grade / Stream", render: r => classLabel(r) },
        { key: "archiveReason", label: "Reason" },
        { label: "Archived", render: r => r.archivedAt ? new Date(r.archivedAt).toLocaleDateString() : "—" }
      ];
      if (canArchiveStudents(user)) {
        columns.push({
          label: "Actions",
          render: (r) => {
            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = "btn-secondary";
            btn.textContent = "Restore to register";
            btn.onclick = async () => {
              if (!confirm(`Restore ${r.firstName} ${r.lastName} (${r.admNo}) to the active register?`)) return;
              try {
                await restoreArchivedStudent(user, r.id);
                showToast("Learner restored", "success");
                await refresh();
              } catch (err) { showToast(err.message, "danger"); }
            };
            return btn;
          }
        });
      }
      listHost.appendChild(renderTable(columns, rows));
    } catch (err) {
      listHost.innerHTML = `<p class="hint">${sanitize(err.message)}</p>`;
    }
  }
  await refresh();
  return page;
}
