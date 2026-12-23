import { changeOwnPassword, getCurrentUser } from '../../core/auth.js';
import { uploadAvatar, clearAvatar, renderAvatarEl, avatarUrlOf } from '../../core/profile.js';
import { getTheme, setTheme } from '../../core/theme.js';
import { showToast } from '../components.js';

export async function renderMyAccountPage(user) {
  const page = document.createElement('div');
  page.className = 'page';
  page.innerHTML = '<h2>My Account</h2>';

  const photoSection = document.createElement('section');
  photoSection.className = 'settings-section profile-photo-section';
  photoSection.innerHTML = '<h3>Profile photo</h3>';
  const photoRow = document.createElement('div');
  photoRow.className = 'profile-photo-row';
  const avatarHost = document.createElement('div');
  avatarHost.className = 'profile-photo-preview';
  const refreshAvatar = () => {
    avatarHost.innerHTML = '';
    avatarHost.appendChild(renderAvatarEl(getCurrentUser() || user, 88));
  };
  refreshAvatar();
  const controls = document.createElement('div');
  controls.className = 'profile-photo-controls';
  const fileInput = document.createElement('input');
  fileInput.type = 'file';
  fileInput.accept = 'image/jpeg,image/png,image/webp';
  fileInput.hidden = true;
  const pickBtn = document.createElement('button');
  pickBtn.type = 'button';
  pickBtn.textContent = avatarUrlOf(user) ? 'Change photo' : 'Upload photo';
  pickBtn.onclick = () => fileInput.click();
  const removeBtn = document.createElement('button');
  removeBtn.type = 'button';
  removeBtn.className = 'btn-secondary';
  removeBtn.textContent = 'Remove photo';
  removeBtn.onclick = async () => {
    try {
      await clearAvatar();
      showToast('Profile photo removed', 'success');
      refreshAvatar();
      pickBtn.textContent = 'Upload photo';
    } catch (err) { showToast(err.message, 'danger'); }
  };
  fileInput.onchange = async () => {
    const file = fileInput.files && fileInput.files[0];
    fileInput.value = '';
    if (!file) return;
    pickBtn.disabled = true;
    pickBtn.textContent = 'Uploading…';
    try {
      const result = await uploadAvatar(file);
      showToast(
        result.mode === 'cloud'
          ? 'Photo saved to cloud'
          : 'Photo saved on this device (connect API + Cloudinary for cloud storage)',
        'success'
      );
      refreshAvatar();
      pickBtn.textContent = 'Change photo';
      try { window.dispatchEvent(new CustomEvent('smp-avatar-updated')); } catch {}
    } catch (err) {
      showToast(err.message, 'danger');
      pickBtn.textContent = avatarUrlOf(getCurrentUser()) ? 'Change photo' : 'Upload photo';
    } finally {
      pickBtn.disabled = false;
    }
  };
  const hint = document.createElement('p');
  hint.className = 'hint';
  hint.textContent = 'Square photos work best. Images are resized before upload. Cloud storage uses Cloudinary when the API is connected.';
  controls.append(pickBtn, removeBtn, fileInput, hint);
  photoRow.append(avatarHost, controls);
  photoSection.appendChild(photoRow);
  page.appendChild(photoSection);

  const themeSection = document.createElement('section');
  themeSection.className = 'settings-section';
  themeSection.innerHTML = '<h3>Appearance</h3>';
  const themeRow = document.createElement('div');
  themeRow.className = 'inline-form';
  const themeSelect = document.createElement('select');
  themeSelect.innerHTML = '<option value="light">Light theme</option><option value="dark">Dark theme</option>';
  themeSelect.value = getTheme();
  themeSelect.onchange = () => {
    setTheme(themeSelect.value);
    showToast((themeSelect.value === 'dark' ? 'Dark' : 'Light') + ' theme on', 'success');
  };
  const themeLabel = document.createElement('label');
  themeLabel.innerHTML = '<span class="field-label">Theme</span>';
  themeLabel.appendChild(themeSelect);
  themeRow.appendChild(themeLabel);
  themeSection.appendChild(themeRow);
  page.appendChild(themeSection);

  const pwHeading = document.createElement('h3');
  pwHeading.textContent = 'Change password';
  page.appendChild(pwHeading);
  const form = document.createElement('form');
  form.className = 'inline-form';
  form.innerHTML = `
    <label><span class="field-label">Current Password</span>
      <input name="currentPassword" type="password" placeholder="Current password" required autocomplete="current-password"></label>
    <label><span class="field-label">New Password</span>
      <input name="newPassword" type="password" placeholder="New password" required autocomplete="new-password"></label>
    <label><span class="field-label">Confirm New Password</span>
      <input name="confirmNewPassword" type="password" placeholder="Confirm new password" required autocomplete="new-password"></label>
    <button type="submit">Change Password</button>
  `;
  form.onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    if (fd.get('newPassword') !== fd.get('confirmNewPassword')) {
      return showToast('New password entries do not match', 'danger');
    }
    try {
      await changeOwnPassword(user, fd.get('currentPassword'), fd.get('newPassword'));
      showToast('Password changed', 'success');
      form.reset();
    } catch (err) { showToast(err.message, 'danger'); }
  };
  page.appendChild(form);
  return page;
}
