import { sanitize } from '../security/sanitize.js';

export function gradeOptions(students) {
  return [...new Set(students.map(s => Number(s.grade)).filter(Number.isFinite))].sort((a,b)=>a-b);
}
export function addStudentFilters(container, students, { includeSchool = false, schools = [] } = {}) {
  let currentStudents = students;
  const wrap = document.createElement('div');
  wrap.className = 'inline-form list-filters';
  const grades = gradeOptions(students);
  const grade = document.createElement('select');
  grade.innerHTML = '<option value="">All grades</option>' + grades.map(g=>`<option value="${g}">Grade ${g}</option>`).join('');
  const stream = document.createElement('select');
  stream.innerHTML = '<option value="">All streams</option>' + [...new Set(students.map(s=>String(s.class||'').trim()).filter(Boolean))].sort().map(s=>`<option value="${sanitize(s)}">${sanitize(s)}</option>`).join('');
  const pathway = document.createElement('select');
  pathway.innerHTML = '<option value="">All pathways</option>' + [...new Set(students.map(s=>s.pathway).filter(Boolean))].sort().map(p=>`<option value="${sanitize(p)}">${sanitize(p)}</option>`).join('');
  const search = document.createElement('input'); search.type='search'; search.placeholder='Search name / admission no';
  let school = null;
  if (includeSchool) {
    school = document.createElement('select');
    school.innerHTML = '<option value="">All schools</option>' + schools.map(s=>`<option value="${sanitize(s.adminKey || s.id)}">${sanitize(s.name || s.adminKey || s.id)}</option>`).join('');
    wrap.appendChild(school);
  }
  wrap.append(grade, stream, pathway, search); container.appendChild(wrap);
  const apply = () => currentStudents.filter(s =>
    (!grade.value || Number(s.grade)===Number(grade.value) || String(s.grade)===String(grade.value)) &&
    (!stream.value || String(s.class||'')===stream.value) &&
    (!pathway.value || String(s.pathway||'')===pathway.value) &&
    (!school || !school.value || String(s.schoolId||'')===school.value) &&
    (!search.value || `${s.firstName||''} ${s.lastName||''} ${s.admNo||''} ${s.knecNumber||''}`.toLowerCase().includes(search.value.toLowerCase()))
  );
  [grade,stream,pathway,search,...(school?[school]:[])].forEach(el=>{ el.addEventListener('input',()=>wrap.dispatchEvent(new CustomEvent('filterschange',{detail:apply()}))); el.addEventListener('change',()=>wrap.dispatchEvent(new CustomEvent('filterschange',{detail:apply()}))); });
  return { element:wrap, apply, setStudents(items) { currentStudents = items || []; }, grade, stream, pathway, search, school };
}
export function addFilterSelect(container, label, options) {
  const el=document.createElement('label'); el.innerHTML=`<span class="field-label">${label}</span>`;
  const select=document.createElement('select'); select.innerHTML='<option value="">All</option>'+options.map(o=>`<option value="${sanitize(o.value)}">${sanitize(o.label)}</option>`).join(''); el.appendChild(select); container.appendChild(el); return select;
}
export function downloadCsv(filename, rows) {
  const csv=rows.map(row=>row.map(v=>'"'+String(v??'').replace(/"/g,'""')+'"').join(',')).join('\r\n');
  const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));
  const a=document.createElement('a'); a.href=url; a.download=filename; a.click(); URL.revokeObjectURL(url);
}
