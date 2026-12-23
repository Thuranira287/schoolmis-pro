// ui/pages/schools.js — super_admin school management.
import { listSchools, createSchool, setSchoolActive, updateSchoolDetails } from '../../modules/settings.js';
import { showToast, renderTable, promptForPassword, openModal } from '../components.js';
import { iconHTML } from '../icons.js';

export async function renderSchoolsPage(user) {
  const page = document.createElement('div');
  page.className = 'page';
  page.innerHTML = '<h2>Schools</h2>';

  const form = document.createElement('form');
  form.className = 'inline-form';
  form.innerHTML = `
    <label><span class="field-label">School Name</span>
      <input name="name" placeholder="School name" required></label>
    <label><span class="field-label">School Access Key</span>
      <input name="adminKey" placeholder="e.g. SCH-NBI-001" required></label>
    <label><span class="field-label">Address</span>
      <input name="address" placeholder="Optional"></label>
    <button type="submit">${iconHTML('plus', 15)}<span>Onboard School</span></button>
  `;
  form.onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    try {
      await createSchool(user, { name: fd.get('name'), adminKey: fd.get('adminKey'), address: fd.get('address') });
      showToast('School onboarded', 'success');
      form.reset();
      renderList();
    } catch (err) { showToast(err.message, 'danger'); }
  };
  page.appendChild(form);

  const listContainer = document.createElement('div');
  page.appendChild(listContainer);

  async function renderList() {
    const schools = await listSchools(user);
    listContainer.innerHTML = '';
    listContainer.appendChild(renderTable([
      { key: 'name', label: 'Name' }, { label: 'School Key', render: r => { const wrap=document.createElement('span'); const value=document.createElement('span'); value.textContent='••••••••'; const btn=document.createElement('button'); btn.type='button'; btn.className='btn-secondary'; btn.textContent='View'; btn.onclick=()=>{ const visible=value.textContent!=='••••••••'; value.textContent=visible?'••••••••':r.adminKey; btn.textContent=visible?'View':'Hide'; }; wrap.append(value,btn); return wrap; } },
      { key: 'address', label: 'Address' }, { label: 'Active', render: r => r.active ? 'Yes' : 'No' },
      {
        label: 'Actions', render: (r) => {
          const wrap=document.createElement('span'); wrap.style.display='inline-flex'; wrap.style.gap='6px';
          const edit=document.createElement('button'); edit.type='button'; edit.className='btn-secondary'; edit.textContent='Edit';
          edit.onclick=()=>{ const body=document.createElement('div'); const editForm=document.createElement('form'); editForm.className='inline-form'; editForm.innerHTML=`<label><span class="field-label">School Name</span><input name="name" required value="${String(r.name||'').replace(/&/g,'&amp;').replace(/"/g,'&quot;')}"></label><label><span class="field-label">School Key</span><input value="${String(r.adminKey||'').replace(/&/g,'&amp;').replace(/"/g,'&quot;')}" readonly></label><label><span class="field-label">Address</span><input name="address" value="${String(r.address||'').replace(/&/g,'&amp;').replace(/"/g,'&quot;')}"></label><button type="submit">Save school details</button>`; body.appendChild(editForm); const modal=openModal({title:'Edit school details',bodyEl:body}); editForm.onsubmit=async ev=>{ev.preventDefault();const fd=new FormData(editForm);try{await updateSchoolDetails(user,r.id,{name:fd.get('name'),address:fd.get('address')});showToast('School details updated','success');modal.remove();await renderList();}catch(err){showToast(err.message,'danger');}}; }; wrap.appendChild(edit);
          const btn = document.createElement('button');
          btn.innerHTML = `${iconHTML('lock', 14)}<span>${r.active ? 'Deactivate' : 'Activate'}</span>`;
          btn.onclick = async () => {
            const password = await promptForPassword(
              r.active
                ? `Deactivating ${r.name} immediately blocks every user at that school from logging in. Confirm your password to continue.`
                : `Reactivate ${r.name}? Confirm your password to continue.`
            );
            if (password === null) return;
            try {
              await setSchoolActive(user, r.id, !r.active, password);
              showToast(`School ${r.active ? 'deactivated' : 'activated'}`, 'success');
              renderList();
            } catch (err) { showToast(err.message, 'danger'); }
          };
          wrap.appendChild(btn); return wrap;
        }
      }
    ], schools));
  }
  await renderList();

  return page;
}

