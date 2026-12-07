import { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, CheckCircle2, Clock, Lock, ShieldCheck, Upload, XCircle } from 'lucide-react';
import { apiFetch, resolveMediaUrl } from '../api';
import { PageHeader } from './ui';
import { SecuritySettings } from './SecuritySettings';

export function ProfileView({ currentUser, onUserUpdated, onBack, onToast }) {
  const [displayName, setDisplayName] = useState(currentUser?.display_name || '');
  const [bio, setBio] = useState(currentUser?.bio || '');
  const [gender, setGender] = useState(currentUser?.gender || '');
  const [latestRequest, setLatestRequest] = useState(null);
  const [selectedFile, setSelectedFile] = useState(null);
  const [localPreview, setLocalPreview] = useState('');
  const [uploading, setUploading] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);
  const [error, setError] = useState('');
  const fileInputRef = useRef(null);

  useEffect(() => {
    setDisplayName(currentUser?.display_name || '');
    setBio(currentUser?.bio || '');
    setGender(currentUser?.gender || '');
  }, [currentUser]);

  const loadStatus = useCallback(async () => {
    try {
      const res = await apiFetch('/api/auth/profile-image/status');
      setLatestRequest(res.latest_request || null);
    } catch {
      // ignore initial status fetch error
    }
  }, []);

  useEffect(() => {
    loadStatus();
  }, [loadStatus]);

  useEffect(() => {
    return () => {
      if (localPreview) URL.revokeObjectURL(localPreview);
    };
  }, [localPreview]);

  function handleFileChange(e) {
    setError('');
    const file = e.target.files?.[0];
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setError('Only PNG, JPEG, or WebP images are allowed.');
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setError('Image must be 2 MB or smaller.');
      return;
    }
    if (localPreview) URL.revokeObjectURL(localPreview);
    setSelectedFile(file);
    setLocalPreview(URL.createObjectURL(file));
  }

  async function handleUploadSubmit(e) {
    e.preventDefault();
    if (!selectedFile) {
      setError('Please select an image first.');
      return;
    }
    setUploading(true);
    setError('');
    try {
      const form = new FormData();
      form.append('file', selectedFile);
      const res = await apiFetch('/api/auth/profile-image', {
        method: 'POST',
        body: form
      });
      setLatestRequest(res.request);
      setSelectedFile(null);
      if (localPreview) {
        URL.revokeObjectURL(localPreview);
        setLocalPreview('');
      }
      if (fileInputRef.current) fileInputRef.current.value = '';
      onToast?.(res.message || 'Submitted for Admin approval.');
    } catch (err) {
      setError(err.message);
    } finally {
      setUploading(false);
    }
  }

  async function handleSaveDetails(e) {
    e.preventDefault();
    setSavingProfile(true);
    setError('');
    try {
      const res = await apiFetch('/api/auth/profile', {
        method: 'PATCH',
        body: JSON.stringify({ display_name: displayName, bio, gender })
      });
      onUserUpdated?.(res.user);
      onToast?.('Profile details saved.');
    } catch (err) {
      setError(err.message);
    } finally {
      setSavingProfile(false);
    }
  }

  if (!currentUser) return null;

  const statusChip = latestRequest ? {
    pending: { icon: Clock, label: 'Pending Admin Approval', className: 'border-amber-400/30 bg-amber-500/10 text-amber-200' },
    approved: { icon: CheckCircle2, label: 'Approved', className: 'border-emerald-400/30 bg-emerald-500/10 text-emerald-200' },
    rejected: { icon: XCircle, label: 'Rejected', className: 'border-rose-400/30 bg-rose-500/10 text-rose-200' }
  }[latestRequest.status] : null;

  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader
        eyebrow="Account"
        title="Profile & Photo"
        subtitle="Your public face in the lobby, and the private details that stay yours."
        backLabel="Back"
        onBack={onBack}
      />

      {error ? (
        <div className="mb-5 rounded-2xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
          {error}
        </div>
      ) : null}

      {/* Identity card */}
      <section className="rw-card mb-5 flex flex-col gap-5 p-6 sm:flex-row sm:items-center">
        <div className="relative shrink-0">
          <img
            src={localPreview || resolveMediaUrl(currentUser.avatar_url)}
            alt={currentUser.display_name}
            className="h-24 w-24 rounded-full bg-slate-800 object-cover ring-2 ring-fuchsia-400/40"
          />
          <span className="absolute -bottom-1 -right-1 rounded-full bg-fuchsia-600 p-2 ring-2 ring-[#0f0b1a]">
            <Camera className="h-3.5 w-3.5 text-white" aria-hidden="true" />
          </span>
        </div>
        <div className="min-w-0 flex-1">
          <h2 className="rw-display text-3xl leading-tight text-ivory">{currentUser.display_name}</h2>
          <p className="text-xs text-slate-300">@{currentUser.username}</p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <span className="rw-badge border border-fuchsia-400/30 bg-fuchsia-500/10 text-fuchsia-200">
              {currentUser.role}
            </span>
            <span className="rw-badge border border-white/10 bg-white/[0.04] text-slate-300">
              <ShieldCheck className="h-2.5 w-2.5" aria-hidden="true" />
              {currentUser.verified_girl ? 'Verified Girl · half cast entry' : 'Verified account'}
            </span>
          </div>
          {bio ? <p className="mt-3 max-w-lg text-xs leading-relaxed text-slate-300">{bio}</p> : null}
        </div>
      </section>

      <div className="mb-5 flex items-start gap-3 rounded-2xl border border-cyan-500/25 bg-cyan-500/[0.08] p-4">
        <Lock className="mt-0.5 h-4 w-4 shrink-0 text-cyan-300" aria-hidden="true" />
        <div>
          <div className="text-xs font-bold text-white">Photo privacy</div>
          <p className="mt-0.5 text-[11px] leading-relaxed text-cyan-100/85">
            New photos need admin approval. Your profile photo stays private in rooms; only your character portrait appears in seats and chat.
          </p>
        </div>
      </div>

      <div className="grid gap-5 md:grid-cols-2">
        {/* Profile photo */}
        <form onSubmit={handleUploadSubmit} className="rw-card flex flex-col gap-4 p-5">
          <div>
            <p className="rw-eyebrow">
              <span className="rw-eyebrow-rule" aria-hidden="true" />
              Portrait
            </p>
            <h3 className="rw-display mt-1.5 text-2xl text-ivory">Change your photo</h3>
          </div>

          <label className="block cursor-pointer">
            <span className="rw-label">Profile image (PNG, JPG, WebP · max 2 MB)</span>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={handleFileChange}
              className="block w-full text-xs text-slate-300 file:mr-3 file:rounded-full file:border-0 file:bg-white/10 file:px-3.5 file:py-2 file:text-xs file:font-semibold file:text-white hover:file:bg-white/20"
            />
          </label>

          <button
            type="submit"
            disabled={!selectedFile || uploading}
            className="rw-btn rw-btn-primary w-full text-xs"
          >
            <Upload className="h-3.5 w-3.5" aria-hidden="true" />
            {uploading ? 'Uploading…' : 'Submit for approval'}
          </button>

          {latestRequest ? (
            <div className="rw-card-inset space-y-1.5 p-3.5 text-[11px]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-slate-300">Latest upload</span>
                {statusChip ? (
                  <span className={`rw-badge border ${statusChip.className}`}>
                    <statusChip.icon className="h-2.5 w-2.5" aria-hidden="true" />
                    {statusChip.label}
                  </span>
                ) : null}
              </div>
              <div className="truncate text-slate-300">{latestRequest.original_filename}</div>
              {latestRequest.moderation_notes ? (
                <div className="text-slate-300">{latestRequest.moderation_notes}</div>
              ) : null}
            </div>
          ) : null}
        </form>

        {/* Details */}
        <form onSubmit={handleSaveDetails} className="rw-card flex flex-col gap-4 p-5">
          <div>
            <p className="rw-eyebrow">
              <span className="rw-eyebrow-rule" aria-hidden="true" />
              Details
            </p>
            <h3 className="rw-display mt-1.5 text-2xl text-ivory">About you</h3>
          </div>

          <div>
            <label className="rw-label" htmlFor="profile-display-name">Display name</label>
            <input
              id="profile-display-name"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              maxLength={40}
              required
              className="rw-field"
            />
          </div>

          <div>
            <label className="rw-label" htmlFor="profile-gender">Gender for roleplay casting</label>
            <select
              id="profile-gender"
              value={gender}
              onChange={(e) => setGender(e.target.value)}
              className="rw-field"
            >
              <option value="">Select your gender</option>
              <option value="female">Female</option>
              <option value="male">Male</option>
            </select>
            <p className="mt-1 text-[10px] text-slate-400">
              You can only take a cast role that matches this selection.
            </p>
          </div>

          <div>
            <label className="rw-label" htmlFor="profile-bio">Bio</label>
            <textarea
              id="profile-bio"
              rows={5}
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              maxLength={220}
              placeholder="Tell others what kind of Roleplay Worlds you enjoy..."
              className="rw-field resize-none"
            />
            <p className="mt-1.5 text-right text-[10px] text-slate-500">{bio.length}/220</p>
          </div>

          <button
            type="submit"
            disabled={savingProfile}
            className="rw-btn rw-btn-quiet mt-auto w-full text-xs"
          >
            {savingProfile ? 'Saving…' : 'Save profile details'}
          </button>
        </form>
      </div>

      <div className="mt-5">
        <SecuritySettings currentUser={currentUser} onUserUpdated={onUserUpdated} onToast={onToast} />
      </div>
    </div>
  );
}
