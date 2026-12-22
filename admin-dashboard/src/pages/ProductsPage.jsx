import React, { useState, useEffect } from 'react';
import {
  Package,
  Plus,
  Edit2,
  Trash2,
  Search,
  Tag,
  Boxes,
  X
} from 'lucide-react';
import DataTable from '../components/DataTable';
import ConfirmDialog from '../components/ConfirmDialog';
import { useToast } from '../context/ToastContext';
import { formatCurrency, formatDateTime } from '../utils/formatters';
import api from '../services/api';

export default function ProductsPage() {
  const toast = useToast();

  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(true);

  // Add / Edit Modal State
  const [modalOpen, setModalOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState(null);
  const [formData, setFormData] = useState({ name: '', type: 'Piece', price: '' });
  const [saving, setSaving] = useState(false);

  // Delete Modal State
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [productToDelete, setProductToDelete] = useState(null);
  const [deleting, setDeleting] = useState(false);

  const fetchProducts = async () => {
    setLoading(true);
    try {
      const res = await api.get('/api/products');
      setProducts(res.data || []);
    } catch (err) {
      console.error('Failed to load products:', err);
      toast.error('Failed to load product catalog');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchProducts();
  }, []);

  const handleOpenAdd = () => {
    setEditingProduct(null);
    setFormData({ name: '', type: 'Piece', price: '' });
    setModalOpen(true);
  };

  const handleOpenEdit = (prod) => {
    setEditingProduct(prod);
    setFormData({
      name: prod.product_name || prod.name || '',
      type: prod.type || 'Piece',
      price: prod.price || ''
    });
    setModalOpen(true);
  };

  const handleSaveProduct = async (e) => {
    e.preventDefault();
    if (!formData.name.trim() || !formData.price) {
      toast.error('Product name and price are required.');
      return;
    }

    setSaving(true);
    try {
      if (editingProduct) {
        await api.put(`/api/products/${editingProduct.id}`, {
          product_name: formData.name.trim(),
          type: formData.type,
          price: parseFloat(formData.price)
        });
        toast.success('Product updated successfully.');
      } else {
        await api.post('/api/products', {
          product_name: formData.name.trim(),
          type: formData.type,
          price: parseFloat(formData.price)
        });
        toast.success('Product added to catalog.');
      }
      setModalOpen(false);
      fetchProducts();
    } catch (err) {
      const msg = err.response?.data?.error || 'Failed to save product.';
      toast.error(msg);
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteProduct = async () => {
    if (!productToDelete) return;
    setDeleting(true);
    try {
      await api.delete(`/api/products/${productToDelete.id}`);
      toast.success('Product removed from catalog.');
      setDeleteModalOpen(false);
      setProductToDelete(null);
      fetchProducts();
    } catch (err) {
      const msg = err.response?.data?.error || 'Failed to delete product.';
      toast.error(msg);
    } finally {
      setDeleting(false);
    }
  };

  // Metrics by unit
  const pieceCount = products.filter(p => p.type === 'Piece').length;
  const boxCount = products.filter(p => p.type === 'Box').length;
  const packCount = products.filter(p => p.type === 'Pack').length;
  const avgPrice = products.length > 0
    ? products.reduce((s, p) => s + (parseFloat(p.price) || 0), 0) / products.length
    : 0;

  const columns = [
    {
      header: 'Product Name',
      field: 'product_name',
      render: (row) => (
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 flex items-center justify-center font-bold text-xs shrink-0">
            <Tag className="w-4 h-4" />
          </div>
          <div className="font-bold text-slate-900 dark:text-white">
            {row.product_name || row.name}
          </div>
        </div>
      )
    },
    {
      header: 'Unit Type',
      field: 'type',
      render: (row) => (
        <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold ${
          row.type === 'Box'
            ? 'bg-purple-50 dark:bg-purple-950/40 text-purple-700 dark:text-purple-400 border border-purple-200 dark:border-purple-800'
            : row.type === 'Pack'
            ? 'bg-cyan-50 dark:bg-cyan-950/40 text-cyan-700 dark:text-cyan-400 border border-cyan-200 dark:border-cyan-800'
            : 'bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-400 border border-indigo-200 dark:border-indigo-800'
        }`}>
          {row.type || 'Piece'}
        </span>
      )
    },
    {
      header: 'Unit Price',
      field: 'price',
      render: (row) => (
        <span className="font-bold text-slate-900 dark:text-white">
          {formatCurrency(row.price)}
        </span>
      )
    },
    {
      header: 'Created On',
      field: 'created_at',
      render: (row) => (
        <span className="text-xs text-slate-500">
          {formatDateTime(row.created_at)}
        </span>
      )
    },
    {
      header: 'Actions',
      sortable: false,
      render: (row) => (
        <div className="flex items-center gap-1">
          <button
            onClick={() => handleOpenEdit(row)}
            className="p-1.5 rounded-lg text-slate-400 hover:text-brand-600 hover:bg-brand-50 dark:hover:bg-brand-950/50 transition-colors"
            title="Edit Product"
          >
            <Edit2 className="w-4 h-4" />
          </button>
          <button
            onClick={() => {
              setProductToDelete(row);
              setDeleteModalOpen(true);
            }}
            className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/50 transition-colors"
            title="Delete Product"
          >
            <Trash2 className="w-4 h-4" />
          </button>
        </div>
      )
    }
  ];

  return (
    <div className="space-y-6">
      {/* Header Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-extrabold text-slate-900 dark:text-white tracking-tight">
            Product Catalog & Pricing
          </h2>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
            Manage master inventory models, units (Piece, Box, Pack), and retail rates
          </p>
        </div>

        <button
          onClick={handleOpenAdd}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-brand-600 hover:bg-brand-700 text-white transition-colors shadow-sm self-start sm:self-auto"
        >
          <Plus className="w-4 h-4" />
          <span>Add New Product</span>
        </button>
      </div>

      {/* Catalog KPI Pills */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <div className="glass-card rounded-2xl p-4 border text-xs">
          <span className="text-slate-400 block font-medium">Total Products</span>
          <span className="text-xl font-extrabold text-slate-900 dark:text-white">{products.length}</span>
        </div>
        <div className="glass-card rounded-2xl p-4 border text-xs">
          <span className="text-slate-400 block font-medium">Piece Units</span>
          <span className="text-xl font-extrabold text-indigo-600 dark:text-indigo-400">{pieceCount}</span>
        </div>
        <div className="glass-card rounded-2xl p-4 border text-xs">
          <span className="text-slate-400 block font-medium">Box / Pack Units</span>
          <span className="text-xl font-extrabold text-purple-600 dark:text-purple-400">{boxCount + packCount}</span>
        </div>
        <div className="glass-card rounded-2xl p-4 border text-xs">
          <span className="text-slate-400 block font-medium">Average Price</span>
          <span className="text-xl font-extrabold text-slate-900 dark:text-white">{formatCurrency(avgPrice)}</span>
        </div>
      </div>

      {/* Main Products Table */}
      <DataTable
        columns={columns}
        data={products}
        loading={loading}
        searchPlaceholder="Search product name, unit, price..."
        searchKey="product_name"
        pageSize={12}
      />

      {/* Add / Edit Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm animate-in fade-in duration-150">
          <div className="glass-card rounded-3xl max-w-md w-full p-6 shadow-dropdown border">
            <div className="flex items-center justify-between pb-4 border-b border-slate-200 dark:border-slate-800 mb-4">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                {editingProduct ? 'Edit Product Item' : 'Add Item to Catalog'}
              </h3>
              <button
                onClick={() => setModalOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveProduct} className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Product Name *
                </label>
                <input
                  type="text"
                  value={formData.name}
                  onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                  placeholder="e.g. Premium Agarbatti"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:ring-2 focus:ring-brand-500 focus:outline-none"
                  required
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Unit Type *
                </label>
                <select
                  value={formData.type}
                  onChange={(e) => setFormData({ ...formData, type: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:ring-2 focus:ring-brand-500 focus:outline-none"
                >
                  <option value="Piece">Piece</option>
                  <option value="Box">Box</option>
                  <option value="Pack">Pack</option>
                </select>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Price (₹ INR) *
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={formData.price}
                  onChange={(e) => setFormData({ ...formData, price: e.target.value })}
                  placeholder="e.g. 150.00"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:ring-2 focus:ring-brand-500 focus:outline-none"
                  required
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
                  {saving ? 'Saving...' : editingProduct ? 'Update Product' : 'Add to Catalog'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation */}
      <ConfirmDialog
        isOpen={deleteModalOpen}
        title="Delete Product Item?"
        message={`Are you sure you want to remove "${productToDelete?.product_name || productToDelete?.name}" from the product catalog? Existing bills will retain their line item history.`}
        confirmLabel="Delete Item"
        confirmVariant="danger"
        loading={deleting}
        onConfirm={handleDeleteProduct}
        onCancel={() => {
          setDeleteModalOpen(false);
          setProductToDelete(null);
        }}
      />
    </div>
  );
}
