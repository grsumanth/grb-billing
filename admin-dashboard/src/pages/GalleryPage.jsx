import React, { useState, useEffect } from 'react';
import {
  Image as ImageIcon,
  Plus,
  Trash2,
  Tag,
  X,
  Upload
} from 'lucide-react';
import ConfirmDialog from '../components/ConfirmDialog';
import { TableSkeleton } from '../components/SkeletonLoader';
import { EmptyState } from '../components/EmptyState';
import { useToast } from '../context/ToastContext';
import { formatCurrency, formatDateTime } from '../utils/formatters';
import api from '../services/api';

export default function GalleryPage() {
  const toast = useToast();

  const [gallery, setGallery] = useState([]);
  const [loading, setLoading] = useState(true);

  // Add modal
  const [modalOpen, setModalOpen] = useState(false);
  const [name, setName] = useState('');
  const [price, setPrice] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [saving, setSaving] = useState(false);

  // Delete modal
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [itemToDelete, setItemToDelete] = useState(null);
  const [deleting, setDeleting] = useState(false);

  const fetchGallery = async () => {
    setLoading(true);
    try {
      const res = await api.get('/api/gallery');
      setGallery(res.data || []);
    } catch (err) {
      console.error('Failed to load gallery:', err);
      toast.error('Failed to load gallery catalog');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchGallery();
  }, []);

  const handleCreate = async (e) => {
    e.preventDefault();
    if (!name.trim()) return;

    setSaving(true);
    try {
      await api.post('/api/gallery', {
        name: name.trim(),
        price: parseFloat(price) || 0,
        images: imageUrl.trim() ? [imageUrl.trim()] : []
      });
      toast.success('Gallery item added successfully.');
      setModalOpen(false);
      setName('');
      setPrice('');
      setImageUrl('');
      fetchGallery();
    } catch (err) {
      toast.error('Failed to create gallery item');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!itemToDelete) return;
    setDeleting(true);
    try {
      await api.delete(`/api/gallery/${itemToDelete.id}`);
      toast.success('Item deleted from gallery.');
      setDeleteModalOpen(false);
      setItemToDelete(null);
      fetchGallery();
    } catch (err) {
      toast.error('Failed to delete gallery item');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-extrabold text-slate-900 dark:text-white tracking-tight">
            Product Visual Gallery
          </h2>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
            Showcase pooja item photos, catalog images, and package previews
          </p>
        </div>

        <button
          onClick={() => setModalOpen(true)}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-brand-600 hover:bg-brand-700 text-white transition-colors shadow-sm self-start sm:self-auto"
        >
          <Plus className="w-4 h-4" />
          <span>Add Gallery Item</span>
        </button>
      </div>

      {/* Grid */}
      {loading ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-6">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="glass-card rounded-3xl p-4 border animate-pulse">
              <div className="h-44 bg-slate-200 dark:bg-slate-800 rounded-2xl mb-3"></div>
              <div className="h-4 bg-slate-200 dark:bg-slate-800 rounded w-28 mb-2"></div>
              <div className="h-3 bg-slate-200 dark:bg-slate-800 rounded w-20"></div>
            </div>
          ))}
        </div>
      ) : gallery.length === 0 ? (
        <EmptyState
          title="No gallery items found"
          description="Click 'Add Gallery Item' to upload your first product image."
        />
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-6">
          {gallery.map(item => {
            const img = Array.isArray(item.images) && item.images.length > 0 ? item.images[0] : null;
            return (
              <div
                key={item.id}
                className="glass-card rounded-3xl border overflow-hidden transition-all duration-200 hover:shadow-card-hover group flex flex-col justify-between"
              >
                <div>
                  <div className="h-48 bg-slate-100 dark:bg-slate-800/60 overflow-hidden relative">
                    {img ? (
                      <img
                        src={img}
                        alt={item.name}
                        className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-slate-400">
                        <ImageIcon className="w-10 h-10 opacity-40" />
                      </div>
                    )}
                    <button
                      onClick={() => {
                        setItemToDelete(item);
                        setDeleteModalOpen(true);
                      }}
                      className="absolute top-2 right-2 p-1.5 rounded-xl bg-slate-900/60 backdrop-blur-md text-white/80 hover:text-rose-400 opacity-0 group-hover:opacity-100 transition-all"
                      title="Delete Item"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="p-4">
                    <h4 className="font-bold text-slate-900 dark:text-white text-sm truncate">
                      {item.name}
                    </h4>
                    <div className="text-xs font-bold text-indigo-600 dark:text-indigo-400 mt-1">
                      {formatCurrency(item.price)}
                    </div>
                  </div>
                </div>

                <div className="px-4 pb-4 pt-1 border-t border-slate-100 dark:border-slate-800/80 text-[10px] text-slate-400">
                  Added on {formatDateTime(item.created_at)}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Add Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm animate-in fade-in duration-150">
          <div className="glass-card rounded-3xl max-w-md w-full p-6 shadow-dropdown border">
            <div className="flex items-center justify-between pb-4 border-b border-slate-200 dark:border-slate-800 mb-4">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Add Visual Gallery Item
              </h3>
              <button
                onClick={() => setModalOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreate} className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Item Title *
                </label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Traditional Brass Diya"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:ring-2 focus:ring-brand-500 focus:outline-none"
                  required
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Approximate Price (₹ INR)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={price}
                  onChange={(e) => setPrice(e.target.value)}
                  placeholder="e.g. 450.00"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:ring-2 focus:ring-brand-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Image URL (or Base64 data)
                </label>
                <input
                  type="text"
                  value={imageUrl}
                  onChange={(e) => setImageUrl(e.target.value)}
                  placeholder="https://example.com/item.jpg"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:ring-2 focus:ring-brand-500 focus:outline-none"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-4">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  disabled={saving}
                  className="px-4 py-2 rounded-xl font-semibold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 rounded-xl font-semibold bg-brand-600 hover:bg-brand-700 text-white transition-colors"
                >
                  {saving ? 'Adding...' : 'Add Item'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation */}
      <ConfirmDialog
        isOpen={deleteModalOpen}
        title="Delete Gallery Item?"
        message={`Are you sure you want to remove "${itemToDelete?.name}" from the gallery?`}
        confirmLabel="Delete Item"
        confirmVariant="danger"
        loading={deleting}
        onConfirm={handleDelete}
        onCancel={() => {
          setDeleteModalOpen(false);
          setItemToDelete(null);
        }}
      />
    </div>
  );
}
