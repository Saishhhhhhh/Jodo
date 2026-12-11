import axios, { AxiosError, InternalAxiosRequestConfig } from 'axios';

export const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000';

export const getImageUrl = (url?: string) => {
  if (!url) return '';
  if (url.startsWith('/uploads/')) return `${API_URL}${url}`;
  return url;
};

export const apiClient = axios.create({
  baseURL: `${API_URL}/api`,
  timeout: 15_000,
  headers: { 'Content-Type': 'application/json' },
});

// Request interceptor — attach access token
apiClient.interceptors.request.use(
  (config: InternalAxiosRequestConfig) => {
    if (typeof window !== 'undefined') {
      const token = localStorage.getItem('access_token');
      if (token) {
        config.headers.Authorization = `Bearer ${token}`;
      }
    }
    return config;
  },
  (error) => Promise.reject(error)
);

let isRefreshing = false;
let failedQueue: Array<{
  resolve: (token: string) => void;
  reject: (error: unknown) => void;
}> = [];

function processQueue(error: unknown, token: string | null = null) {
  failedQueue.forEach(({ resolve, reject }) => {
    if (error) {
      reject(error);
    } else if (token) {
      resolve(token);
    }
  });
  failedQueue = [];
}

// Response interceptor — handle 401 with token refresh
apiClient.interceptors.response.use(
  (response) => response,
  async (error: AxiosError) => {
    const originalRequest = error.config as InternalAxiosRequestConfig & { _retry?: boolean };

    if (error.response?.status === 401 && !originalRequest._retry) {
      if (isRefreshing) {
        // Queue the request while we wait for refresh
        return new Promise((resolve, reject) => {
          failedQueue.push({ resolve, reject });
        })
          .then((token) => {
            originalRequest.headers.Authorization = `Bearer ${token}`;
            return apiClient(originalRequest);
          })
          .catch((err) => Promise.reject(err));
      }

      originalRequest._retry = true;
      isRefreshing = true;

      try {
        const refreshToken = localStorage.getItem('refresh_token');
        if (!refreshToken) throw new Error('No refresh token');

        const response = await axios.post(
          `${API_URL}/api/admin/auth/refresh`,
          { refreshToken },
          { timeout: 10_000 }
        );
        const { accessToken, refreshToken: newRefreshToken } = response.data.data;

        localStorage.setItem('access_token', accessToken);
        localStorage.setItem('refresh_token', newRefreshToken);

        processQueue(null, accessToken);
        originalRequest.headers.Authorization = `Bearer ${accessToken}`;
        return apiClient(originalRequest);
      } catch (refreshError) {
        processQueue(refreshError, null);
        // Clear auth and redirect to login
        localStorage.removeItem('access_token');
        localStorage.removeItem('refresh_token');
        if (typeof window !== 'undefined') {
          window.location.href = '/login';
        }
        return Promise.reject(refreshError);
      } finally {
        isRefreshing = false;
      }
    }

    return Promise.reject(error);
  }
);

// -- API functions --

export const authApi = {
  login: (email: string, password: string) =>
    apiClient.post('/admin/auth/login', { email, password }),
  logout: (refreshToken: string) =>
    apiClient.post('/admin/auth/logout', { refreshToken }),
  me: () => apiClient.get('/admin/auth/me'),
  changePassword: (data: { currentPassword: string; newPassword: string; otp?: string }) =>
    apiClient.put('/admin/auth/change-password', data),
  sendChangePasswordOtp: () =>
    apiClient.post('/admin/auth/send-change-password-otp'),
  forgotPassword: (email: string) =>
    apiClient.post('/admin/auth/forgot-password', { email }),
  resetPassword: (data: { email: string; otp: string; newPassword: string }) =>
    apiClient.post('/admin/auth/reset-password', data),
};

export const dashboardApi = {
  summary: () => apiClient.get('/admin/dashboard/summary'),
};

export const staffApi = {
  list: (params?: Record<string, unknown>) => apiClient.get('/admin/staff', { params }),
  roles: () => apiClient.get('/admin/staff/roles'),
  create: (data: Record<string, unknown>) => apiClient.post('/admin/staff', data),
  update: (id: string, data: Record<string, unknown>) => apiClient.put(`/admin/staff/${id}`, data),
  delete: (id: string) => apiClient.delete(`/admin/staff/${id}`),
};

export const productsApi = {
  list: (params?: Record<string, unknown>) => apiClient.get('/admin/products', { params }),
  get: (id: string) => apiClient.get(`/admin/products/${id}`),
  analytics: (params?: Record<string, unknown>) => apiClient.get('/admin/products/analytics', { params }),
  create: (data: any) => apiClient.post('/admin/products', data),
  update: (id: string, data: any) => apiClient.put(`/admin/products/${id}`, data),
  delete: (id: string) => apiClient.delete(`/admin/products/${id}`),
  bulkDelete: (ids: string[]) => apiClient.post('/admin/products/bulk-delete', { ids }),
  bulkImport: (products: any[]) => apiClient.post('/admin/products/bulk-import', { products }),
};

export const analyticsApi = {
  sales: (params?: { dateRange?: string }) => apiClient.get('/admin/analytics/sales', { params }),
  overview: () => apiClient.get('/admin/analytics/overview'),
  funnel: () => apiClient.get('/admin/analytics/funnel'),
};

export const ordersApi = {
  list: (params?: Record<string, unknown>) => apiClient.get('/admin/orders', { params }),
  get: (id: string) => apiClient.get(`/admin/orders/${id}`),
  create: (data: any) => apiClient.post('/admin/orders', data),
  update: (id: string, data: any) => apiClient.put(`/admin/orders/${id}`, data),
  fulfill: (id: string, data: any) => apiClient.post(`/admin/orders/${id}/fulfill`, data),
};

export const customersApi = {
  list: (params?: Record<string, unknown>) => apiClient.get('/admin/customers', { params }),
  create: (data: any) => apiClient.post('/admin/customers', data),
  update: (id: string, data: any) => apiClient.put(`/admin/customers/${id}`, data),
  delete: (id: string) => apiClient.delete(`/admin/customers/${id}`),
  resetPassword: (id: string, data: { password: string }) => apiClient.post(`/admin/customers/${id}/reset-password`, data),
};

export const inventoryApi = {
  list: (params?: Record<string, unknown>) => apiClient.get('/admin/inventory', { params }),
  update: (id: string, data: any) => apiClient.put(`/admin/inventory/${id}`, data),
  adjust: (data: {
    sku: string;
    action: 'ADD_STOCK' | 'REMOVE_STOCK' | 'SET_STOCK' | 'UPDATE_REORDER_LEVEL';
    quantity: number;
    reason?: string;
  }) => apiClient.post('/admin/inventory/adjust', data),
  history: (sku: string) => apiClient.get(`/admin/inventory/${encodeURIComponent(sku)}/history`),
  intelligence: () => apiClient.get('/admin/inventory/intelligence'),
};

export const inventoryIntelligenceApi = {
  data: () => apiClient.get('/admin/inventory/intelligence/data'),
  summary: (params?: Record<string, unknown>) => apiClient.get('/admin/inventory/intelligence/summary', { params }),
  stockStatus: (params?: Record<string, unknown>) => apiClient.get('/admin/inventory/intelligence/stock-status', { params }),
  categorySummary: (params?: Record<string, unknown>) => apiClient.get('/admin/inventory/intelligence/category-summary', { params }),
  demandSignals: (params?: Record<string, unknown>) => apiClient.get('/admin/inventory/intelligence/demand-signals', { params }),
  attentionRequired: (params?: Record<string, unknown>) => apiClient.get('/admin/inventory/intelligence/attention-required', { params }),
  stockMovements: (params?: Record<string, unknown>) => apiClient.get('/admin/inventory/intelligence/stock-movements', { params }),
  aiAnalysis: () => apiClient.get('/admin/inventory/intelligence/ai-analysis'),
  generateAiAnalysis: () => apiClient.post('/admin/inventory/intelligence/ai-analysis'),
};

export const inventoryReservationsApi = {
  list: () => apiClient.get('/admin/inventory/intelligence/reservations'),
  create: (data: any) => apiClient.post('/admin/inventory/intelligence/reservations', data),
  release: (id: string) => apiClient.patch(`/admin/inventory/intelligence/reservations/${id}/release`),
  convert: (id: string) => apiClient.patch(`/admin/inventory/intelligence/reservations/${id}/convert`),
};

export const discountsApi = {
  list: (params?: Record<string, unknown>) => apiClient.get('/admin/discounts', { params }),
  create: (data: any) => apiClient.post('/admin/discounts', data),
  update: (id: string, data: any) => apiClient.put(`/admin/discounts/${id}`, data),
  delete: (id: string) => apiClient.delete(`/admin/discounts/${id}`),
};

export const appsApi = {
  list: (params?: Record<string, unknown>) => apiClient.get('/admin/apps', { params }),
};

export const storeApi = {
  get: () => apiClient.get('/admin/store'),
  update: (data: Record<string, unknown>) => apiClient.put('/admin/store', data),
};

export const auditLogsApi = {
  list: () => apiClient.get('/admin/audit-logs'),
};

export const notificationsApi = {
  list: (params?: Record<string, unknown>) => apiClient.get('/admin/notifications', { params }),
  markAsRead: (id: string) => apiClient.patch(`/admin/notifications/${id}/read`),
  dismiss: (id: string) => apiClient.patch(`/admin/notifications/${id}/dismiss`),
  markAllAsRead: () => apiClient.patch('/admin/notifications/read-all'),
};

export const collectionsApi = {
  list: () => apiClient.get('/admin/collections'),
  create: (data: any) => apiClient.post('/admin/collections', data),
  update: (id: string, data: any) => apiClient.put(`/admin/collections/${id}`, data),
  delete: (id: string) => apiClient.delete(`/admin/collections/${id}`),
};

export const giftCardsApi = {
  list: () => apiClient.get('/admin/gift-cards'),
  create: (data: any) => apiClient.post('/admin/gift-cards', data),
  update: (id: string, data: any) => apiClient.put(`/admin/gift-cards/${id}`, data),
  delete: (id: string) => apiClient.delete(`/admin/gift-cards/${id}`),
};

export const reviewsApi = {
  list: () => apiClient.get('/admin/reviews'),
  update: (id: string, data: any) => apiClient.put(`/admin/reviews/${id}`, data),
  delete: (id: string) => apiClient.delete(`/admin/reviews/${id}`),
};

export const returnsApi = {
  list: () => apiClient.get('/admin/returns'),
  get: (id: string) => apiClient.get(`/admin/returns/${id}`),
  create: (data: any) => apiClient.post('/admin/returns', data),
  update: (id: string, data: any) => apiClient.put(`/admin/returns/${id}`, data),
};

export const customerSegmentsApi = {
  list: () => apiClient.get('/admin/customers/segments'),
  get: (id: string) => apiClient.get(`/admin/customers/segments/${id}`),
  create: (data: any) => apiClient.post('/admin/customers/segments', data),
  delete: (id: string) => apiClient.delete(`/admin/customers/segments/${id}`),
};

export const campaignsApi = {
  list: (params?: Record<string, unknown>) => apiClient.get('/admin/campaigns', { params }),
  create: (data: any) => apiClient.post('/admin/campaigns', data),
  update: (id: string, data: any) => apiClient.put(`/admin/campaigns/${id}`, data),
  delete: (id: string) => apiClient.delete(`/admin/campaigns/${id}`),
};

export const bannersApi = {
  list: (params?: Record<string, unknown>) => apiClient.get('/admin/banners', { params }),
  get: (id: string) => apiClient.get(`/admin/banners/${id}`),
  create: (data: any) => apiClient.post('/admin/banners', data),
  update: (id: string, data: any) => apiClient.put(`/admin/banners/${id}`, data),
  delete: (id: string) => apiClient.delete(`/admin/banners/${id}`),
};

export const mediaApi = {
  list: (params?: Record<string, unknown>) => apiClient.get('/admin/media', { params }),
  upload: (data: any) => apiClient.post('/admin/media/upload', data),
  delete: (id: string) => apiClient.delete(`/admin/media/${id}`),
};

export const navigationApi = {
  list: (params?: Record<string, unknown>) => apiClient.get('/admin/navigation', { params }),
  get: (id: string) => apiClient.get(`/admin/navigation/${id}`),
  create: (data: any) => apiClient.post('/admin/navigation', data),
  update: (id: string, data: any) => apiClient.put(`/admin/navigation/${id}`, data),
  delete: (id: string) => apiClient.delete(`/admin/navigation/${id}`),
};

export const faqsApi = {
  list: (params?: Record<string, unknown>) => apiClient.get('/admin/faqs', { params }),
  get: (id: string) => apiClient.get(`/admin/faqs/${id}`),
  create: (data: any) => apiClient.post('/admin/faqs', data),
  update: (id: string, data: any) => apiClient.put(`/admin/faqs/${id}`, data),
  toggleStatus: (id: string) => apiClient.patch(`/admin/faqs/${id}/toggle-status`),
  delete: (id: string) => apiClient.delete(`/admin/faqs/${id}`),
};

export const blogsApi = {
  list: (params?: Record<string, unknown>) => apiClient.get('/admin/blogs', { params }),
  get: (id: string) => apiClient.get(`/admin/blogs/${id}`),
  create: (data: any) => apiClient.post('/admin/blogs', data),
  update: (id: string, data: any) => apiClient.put(`/admin/blogs/${id}`, data),
  toggleFeatured: (id: string) => apiClient.patch(`/admin/blogs/${id}/toggle-featured`),
  toggleStatus: (id: string) => apiClient.patch(`/admin/blogs/${id}/toggle-status`),
  delete: (id: string) => apiClient.delete(`/admin/blogs/${id}`),
};

export const reportsApi = {
  getDigest: () => apiClient.get('/admin/reports/digest'),
  sendDigest: (targetPhone: string) => apiClient.post('/admin/reports/send-digest', { targetPhone }),
  generateAiSummary: (payload: any) => apiClient.post('/admin/reports/generate-ai-summary', { payload }),
  summary: (params?: Record<string, unknown>) => apiClient.get('/admin/reports/summary', { params }),
  history: () => apiClient.get('/admin/reports/history'),
  get: (id: string) => apiClient.get(`/admin/reports/${id}`),
  generate: (data: any) => apiClient.post('/admin/reports/generate', data),
  delete: (id: string) => apiClient.delete(`/admin/reports/${id}`),
};

export const tasksApi = {
  list: (params?: Record<string, unknown>) => apiClient.get('/admin/tasks', { params }),
  myTasks: (params?: Record<string, unknown>) => apiClient.get('/admin/tasks/my', { params }),
  dashboard: () => apiClient.get('/admin/tasks/dashboard'),
  get: (id: string) => apiClient.get(`/admin/tasks/${id}`),
  create: (data: any) => apiClient.post('/admin/tasks', data),
  update: (id: string, data: any) => apiClient.patch(`/admin/tasks/${id}`, data),
  delete: (id: string) => apiClient.delete(`/admin/tasks/${id}`),
  addComment: (id: string, data: { message: string }) => apiClient.post(`/admin/tasks/${id}/comments`, data),
  addRemark: (id: string, data: { remark: string; status?: string }) => apiClient.post(`/admin/tasks/${id}/remarks`, data),
  updateChecklist: (id: string, data: { id?: string; title?: string; isCompleted?: boolean }) => apiClient.post(`/admin/tasks/${id}/checklist`, data),
};

export const leadsApi = {
  list: (params?: Record<string, unknown>) => apiClient.get('/admin/leads', { params }),
  get: (id: string) => apiClient.get(`/admin/leads/${id}`),
  create: (data: any) => apiClient.post('/admin/leads', data),
  update: (id: string, data: any) => apiClient.put(`/admin/leads/${id}`, data),
  delete: (id: string) => apiClient.delete(`/admin/leads/${id}`),
};

export const aiContentApi = {
  dashboard: () => apiClient.get('/admin/ai-content/dashboard'),
  list: (params?: Record<string, unknown>) => apiClient.get('/admin/ai-content', { params }),
  get: (id: string) => apiClient.get(`/admin/ai-content/${id}`),
  generate: (data: any) => apiClient.post('/admin/ai-content/generate', data),
  regenerate: (id: string, data: any) => apiClient.post(`/admin/ai-content/${id}/regenerate`, data),
  update: (id: string, data: any) => apiClient.put(`/admin/ai-content/${id}`, data),
  submitForReview: (id: string, data?: any) => apiClient.post(`/admin/ai-content/${id}/submit-review`, data),
  approve: (id: string, data?: any) => apiClient.post(`/admin/ai-content/${id}/approve`, data),
  reject: (id: string, data?: any) => apiClient.post(`/admin/ai-content/${id}/reject`, data),
  requestChanges: (id: string, data?: any) => apiClient.post(`/admin/ai-content/${id}/request-changes`, data),
  publish: (id: string, data?: any) => apiClient.post(`/admin/ai-content/${id}/publish`, data),
  delete: (id: string) => apiClient.delete(`/admin/ai-content/${id}`),
};

export const warehouseApi = {
  kpi: () => apiClient.get('/warehouse/kpi'),
  pipeline: () => apiClient.get('/warehouse/pipeline'),
  // Procurement
  procurements: (params?: Record<string, unknown>) => apiClient.get('/warehouse/procurement', { params }),
  createProcurement: (data: any) => apiClient.post('/warehouse/procurement', data),
  updateProcurement: (id: string, data: any) => apiClient.put(`/warehouse/procurement/${id}`, data),
  deleteProcurement: (id: string) => apiClient.delete(`/warehouse/procurement/${id}`),
  // Production
  productionOrders: (params?: Record<string, unknown>) => apiClient.get('/warehouse/production', { params }),
  createProductionOrder: (data: any) => apiClient.post('/warehouse/production', data),
  updateProductionStage: (id: string, data: any) => apiClient.patch(`/warehouse/production/${id}/update-stage`, data),
  completeProduction: (id: string) => apiClient.patch(`/warehouse/production/${id}/complete`),
  // Quality Checks
  qualityChecks: (params?: Record<string, unknown>) => apiClient.get('/warehouse/qc', { params }),
  recordQC: (data: any) => apiClient.post('/warehouse/qc', data),
  updateQC: (id: string, data: any) => apiClient.patch(`/warehouse/qc/${id}`, data),
  // Inventory
  inventory: (params?: Record<string, unknown>) => apiClient.get('/warehouse/inventory', { params }),
  adjustStock: (data: any) => apiClient.post('/warehouse/inventory/adjust', data),
  transferStock: (data: any) => apiClient.post('/warehouse/inventory/transfer', data),
  // Issues & Delays
  issues: (params?: Record<string, unknown>) => apiClient.get('/warehouse/issues', { params }),
  createIssue: (data: any) => apiClient.post('/warehouse/issues', data),
  updateIssueStatus: (id: string, data: any) => apiClient.patch(`/warehouse/issues/${id}/status`, data),
  // Fulfilment
  fulfilment: (params?: Record<string, unknown>) => apiClient.get('/warehouse/fulfilment', { params }),
  allocateFulfilment: (orderId: string) => apiClient.post(`/warehouse/fulfilment/${orderId}/allocate`),
  dispatchFulfilment: (orderId: string) => apiClient.post(`/warehouse/fulfilment/${orderId}/dispatch`),
};

export const smtpApi = {
  get: () => apiClient.get('/admin/settings/smtp'),
  update: (data: any) => apiClient.put('/admin/settings/smtp', data),
  test: (data?: any) => apiClient.post('/admin/settings/smtp/test', data || {}),
  sendTest: (toEmail: string) => apiClient.post('/admin/settings/smtp/send-test', { toEmail }),
};

export const marshalApi = {
  status: () => apiClient.get('/admin/marshal/status'),
  catalog: () => apiClient.get('/admin/marshal/catalog'),
  inventory: (params?: { warehouseId?: string; sku?: string }) =>
    apiClient.get('/admin/marshal/inventory', { params }),
  orderShipments: (orderId: string) =>
    apiClient.get(`/admin/marshal/orders/${orderId}/shipments`),
  submitOrder: (orderId: string) =>
    apiClient.post(`/admin/marshal/orders/${orderId}/submit`),
  createFulfillment: (
    orderId: string,
    data: {
      warehouseId: string;
      mode: 'PTL' | 'Rail' | 'FTL';
      lines: Array<{ externalLineId: string; quantity: number }>;
      notifyCustomer?: boolean;
    }
  ) => apiClient.post(`/admin/marshal/orders/${orderId}/fulfillments`, data),
  syncFulfillment: (marshalId: string) =>
    apiClient.post(`/admin/marshal/fulfillments/${marshalId}/sync`),
  performAction: (
    marshalId: string,
    data: { type: string; expectedVersion?: number; [key: string]: unknown }
  ) => apiClient.post(`/admin/marshal/fulfillments/${marshalId}/actions`, data),
  getDocuments: (marshalId: string) =>
    apiClient.get(`/admin/marshal/fulfillments/${marshalId}/documents`),
  downloadDocument: (
    marshalId: string,
    docType: 'label' | 'consignment_note' | 'pod_form'
  ) =>
    apiClient.get(`/admin/marshal/fulfillments/${marshalId}/documents/${docType}`, {
      responseType: 'blob',
    }),
};

