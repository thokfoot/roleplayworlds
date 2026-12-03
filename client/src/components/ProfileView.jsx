import { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, CheckCircle2, Clock, Lock, ShieldCheck, Upload, XCircle } from 'lucide-react';
import { apiFetch, resolveMediaUrl } from '../api';

export function ProfileView({ currentUser, onUserUpdated, onBack, onToast }) {
  const [displayName, setDisplayName] = useState(currentUser?.display_name || '');
  const [bio, setBio] = useState(currentUser?.bio || '');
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
        body: JSON.stringify({ display_name: displayName, bio })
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

  return (
    <div className="max-w-3xl mx-auto space-y-5">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-xl font-bold text-white">Profile & Photo</h2>
          <p className="text-xs text-slate-400">
            Manage your account profile for {currentUser.role === 'master' ? 'Story Master' : 'Participant'} view.
          </p>
        </div>
        {onBack && (
          <button
            onClick={onBack}
            className="rounded-xl border border-white/10 bg-white/[0.04] px-3 py-1.5 text-xs text-slate-200 hover:bg-white/[0.08]"
          >
            Back
          </button>
        )}
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200">
          {error}
        </div>
      )}

      {/* Privacy & Scope Notice */}
      <div className="flex items-start gap-2.5 rounded-2xl border border-cyan-500/25 bg-cyan-500/10 p-3.5 text-xs text-cyan-100">
        <Lock className="h-4 w-4 text-cyan-300 shrink-0 mt-0.5" />
        <div>
          <div className="font-semibold text-white">Profile-Only Policy (Admin Approved)</div>
          <p className="mt-0.5 text-[11px] text-cyan-200/90">
            Uploaded photos require Admin approval before appearing on your account profile. Live room seats and group chats always use your fictional character portrait — your personal profile image never appears inside group chats.
          </p>
        </div>
      </div>

      <div className="grid gap-5 md:grid-cols-2">
        {/* Upload Profile Photo Card */}
        <form onSubmit={handleUploadSubmit} className="rounded-2xl border border-white/10 bg-slate-900 p-5 space-y-4">
          <div className="flex items-center gap-3.5">
            <div className="relative">
              <img
                src={localPreview || resolveMediaUrl(currentUser.avatar_url)}
                alt={currentUser.display_name}
                className="h-20 w-20 rounded-full object-cover bg-slate-800 ring-2 ring-fuchsia-500/40"
              />
              <span className="absolute -bottom-1 -right-1 rounded-full bg-fuchsia-600 p-1.5 ring-2 ring-slate-900">
                <Camera className="h-3.5 w-3.5 text-white" />
              </span>
            </div>
            <div className="min-w-0">
              <div className="font-bold text-white text-sm truncate">{currentUser.display_name}</div>
              <div className="text-xs text-slate-400">@{currentUser.username}</div>
              <span className="mt-1 inline-block rounded-full bg-fuchsia-500/15 border border-fuchsia-500/30 px-2 py-0.5 text-[10px] font-semibold uppercase text-fuchsia-200">
                {currentUser.role}
              </span>
            </div>
          </div>

          <div className="space-y-2">
            <label className="block text-xs font-medium text-slate-300">
              Choose Profile Image (PNG, JPG, WebP • Max 2 MB)
            </label>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={handleFileChange}
              className="block w-full text-xs text-slate-300 file:mr-3 file:rounded-lg file:border-0 file:bg-white/10 file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-white hover:file:bg-white/20"
            />
          </div>

          <button
            type="submit"
            disabled={!selectedFile || uploading}
            className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl bg-fuchsia-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-fuchsia-500 disabled:opacity-45"
          >
            <Upload className="h-3.5 w-3.5" />
            {uploading ? 'Uploading...' : 'Submit Photo for Admin Approval'}
          </button>

          {latestRequest && (
            <div className="rounded-xl border border-white/10 bg-slate-950 p-3 text-[11px] space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-slate-400">Latest Upload</span>
                {latestRequest.status === 'pending' && (
                  <span className="inline-flex items-center gap-1 font-semibold text-amber-300">
                    <Clock className="h-3 w-3" /> Pending Admin Approval
                  </span>
                )}
                {latestRequest.status === 'approved' && (
                  <span className="inline-flex items-center gap-1 font-semibold text-emerald-300">
                    <CheckCircle2 className="h-3 w-3" /> Approved (Profile Only)
                  </span>
                )}
                {latestRequest.status === 'rejected' && (
                  <span className="inline-flex items-center gap-1 font-semibold text-rose-300">
                    <XCircle className="h-3 w-3" /> Rejected
                  </span>
                )}
              </div>
              <div className="text-slate-300 truncate">{latestRequest.original_filename}</div>
              {latestRequest.moderation_notes && (
                <div className="text-slate-400">{latestRequest.moderation_notes}</div>
              )}
            </div>
          )}
        </form>

        {/* Account Details Form */}
        <form onSubmit={handleSaveDetails} className="rounded-2xl border border-white/10 bg-slate-900 p-5 space-y-3 text-xs">
          <div className="flex items-center gap-2 font-bold text-sm text-white">
            <ShieldCheck className="h-4 w-4 text-emerald-400" />
            Profile Details
          </div>
          <div>
            <label className="mb-1 block text-slate-300">Display Name</label>
            <input
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              maxLength={40}
              required
              className="w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2 text-white"
            />
          </div>
          <div>
            <label className="mb-1 block text-slate-300">Bio</label>
            <textarea
              rows={4}
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              maxLength={220}
              placeholder="Tell others what kind of Roleplay Worlds you enjoy..."
              className="w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2 text-white"
            />
          </div>
          <button
            type="submit"
            disabled={savingProfile}
            className="w-full rounded-xl bg-white/10 px-4 py-2.5 font-semibold text-white hover:bg-white/20 disabled:opacity-50"
          >
            {savingProfile ? 'Saving...' : 'Save Profile Details'}
          </button>
        </form>
      </div>
    </div>
  );
}
