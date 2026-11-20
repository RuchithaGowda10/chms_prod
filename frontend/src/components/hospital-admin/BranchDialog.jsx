/** The form for a branch's name, address and phone, in a dialog. Used by the Branches page and by a solo practitioner's clinic profile. */
import { useState } from "react";
import { Dialog, Section, Field } from "../common/Dialog";
import { sanitizeMobileInput, mobileError } from "../../utils/validation";
import { CitySelect } from "../common/CitySelect";
import { INDIA_STATES } from "../patient/DetailFields";
import { Building2 } from "lucide-react";

const EMPTY_BRANCH = { name: "", address: "", city: "", state: "", pincode: "", phone: "" };

export default function BranchDialog({ initial, onSave, onClose, saving }) {
  const [form, setForm] = useState(initial ? { ...EMPTY_BRANCH, ...initial } : EMPTY_BRANCH);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const phoneErr = mobileError(form.phone);
  const formId = "branch-form";

  function submit(e) {
    e.preventDefault();
    if (phoneErr) return;
    onSave(form);
  }

  return (
    <Dialog
      title={initial ? "Edit branch" : "Add a branch"} icon={Building2} size="md" busy={saving} onClose={onClose}
      subtitle={initial ? "Change where this branch is or how to reach it." : "A branch is a place where patients are seen. You can add its departments after."}
      footer={<>
        <button type="button" className="btn-outline ad-btn" onClick={onClose} disabled={saving}>Cancel</button>
        <button type="submit" form={formId} className="btn-primary ad-btn" disabled={saving || !!phoneErr}>{saving ? "Saving…" : initial ? "Save changes" : "Create branch"}</button>
      </>}
    >
      <form id={formId} onSubmit={submit}>
        <Section title="Branch">
          <Field label="Branch name" required wide>{(id) => <input id={id} value={form.name} onChange={set("name")} placeholder="e.g. Main Hospital" required maxLength={150} />}</Field>
        </Section>
        <Section title="Location" hint="Printed on documents such as prescriptions and bills.">
          <Field label="Address" wide>{(id) => <input id={id} value={form.address} onChange={set("address")} placeholder="Street and area" />}</Field>
          <Field label="State">{(id) => (
            <select id={id} value={form.state} onChange={set("state")}>
              <option value="">Select state</option>
              {(!form.state || INDIA_STATES.includes(form.state) ? INDIA_STATES : [form.state, ...INDIA_STATES])
                .map(st => <option key={st} value={st}>{st}</option>)}
            </select>
          )}</Field>
          <Field label="City">{(id) => <CitySelect id={id} state={form.state} value={form.city} onChange={(v) => setForm((f) => ({ ...f, city: v }))} />}</Field>
          <Field label="Pincode">{(id) => <input id={id} value={form.pincode} onChange={set("pincode")} placeholder="6 digits" inputMode="numeric" maxLength={6} />}</Field>
          <Field label="Phone" error={phoneErr} hint="10-digit mobile number">{(id) => (
            <input id={id} value={form.phone} onChange={(e) => setForm((f) => ({ ...f, phone: sanitizeMobileInput(e.target.value) }))} placeholder="98xxxxxxxx" maxLength={10} inputMode="numeric" />
          )}</Field>
        </Section>
      </form>
    </Dialog>
  );
}
