import { useState, useEffect } from 'react';
import api from '../api/axios';

export function useFiles() {
  const [files, setFiles] = useState([]);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState('');

  const fetchFiles = async () => {
    const res = await api.get('/files');
    setFiles(res.data);
  };

  const uploadFile = async (file) => {
    setUploading(true);
    setUploadError('');
    const formData = new FormData();
    formData.append('file', file);
    try {
      const res = await api.post('/files/upload', formData, {
        headers: { 'Content-Type': 'multipart/form-data' }
      });
      setFiles((prev) => [res.data, ...prev]);
    } catch (err) {
      setUploadError(err.response?.data?.error || 'Upload failed. Try again.');
    } finally {
      setUploading(false);
    }
  };

  const deleteFile = async (id) => {
  setUploadError('');
  try {
    await api.delete(`/files/${id}`);
    setFiles((prev) => prev.filter((f) => f._id !== id));
    return true;
  } catch (err) {
    setUploadError(err.response?.data?.error || 'Could not delete the PDF.');
    fetchFiles().catch(() => {}); // the row may now show as "deleting..."
    return false;
  }
};

  useEffect(() => {
    fetchFiles();
  }, []);

  const hasPending = files.some((f) => f.status === 'queued' || f.status === 'processing');

  useEffect(() => {
  if (!hasPending) return;
  const timer = setInterval(() => { fetchFiles().catch(() => {}); }, 2000);
  return () => clearInterval(timer);
  }, [hasPending]);

  const retryFile = async (id) => {
  setUploadError('');
  try {
    await api.post(`/files/${id}/retry`);
    await fetchFiles();
    return true;
  } catch (err) {
    setUploadError(err.response?.data?.error || 'Could not retry. Try again.');
    return false;
  }
};

  return { files, uploading, uploadError, uploadFile, deleteFile, retryFile };
}