// Copyright (c) 2026 OpenTea Developers
// Licensed under the MIT License. See LICENSE file in the project root for full license information.

'use client'

import { FOLDER_MARKER_TYPE } from '@/domain/document/document-key'
import React, { useState, useEffect, useCallback } from 'react'
import { Folder, FileText, Download, Eye, Upload, ChevronRight, Search, Plus, Tag, Shield, FolderInput, FolderPlus } from 'lucide-react'
import { Button } from '@/components/ui'
import { Modal } from '@/components/ui/Modal/Modal'
import { PageHeader } from '@/components/ui/PageHeader'
import { Stats } from '@/components/features/officer-web/parts'
import styles from './DocumentView.module.css'
import { documentRoot, MARKET_REPORTS_ROOT } from '@/domain/document/document-namespace'
import { DOCUMENT_LEVELS, documentLabelKey, levelOf, type DocumentLevel } from '@/domain/document/document-classification'

type PrivacyState = 'Chỉ mình tôi' | 'Nội bộ HTX' | 'Công khai'

export interface DocumentItem {
  id: string
  name: string
  size: number
  uploadDate: Date
  key: string
  isDir: boolean
  tags: string[]
  privacy: PrivacyState
  classification?: DocumentLevel | null
}

const classificationNames: Record<DocumentLevel, string> = {
  PUBLIC: 'Công khai',
  INTERNAL: 'Nội bộ',
  CONFIDENTIAL: 'Mật',
  SECRET: 'Tối mật',
}

const CATEGORIES = [
  { id: 'Projects/', name: 'Projects', description: 'Các dự án ngắn hạn' },
  { id: 'Areas/', name: 'Areas', description: 'Khu vực quản lý dài hạn' },
  { id: 'Resources/', name: 'Resources', description: 'Tài liệu tham khảo chung' },
  { id: 'Archives/', name: 'Archives', description: 'Lưu trữ cũ' }
]

/** The grant is a POST policy: the form carries its fields (key, type, policy, signature) and the file last. Shared with the lifecycle screens. */
export function postToStorage(grant: { uploadUrl: string; fields: Record<string, string> }, body: Blob) {
  const form = new FormData()
  Object.entries(grant.fields).forEach(([name, value]) => form.append(name, value))
  form.append('file', body)
  return fetch(grant.uploadUrl, { method: 'POST', body: form })
}

/** `onAdopt` is given only while the document lifecycle is on; without it the flat list is exactly as before. */
export function DocumentView({ htxCode, variant, canLabel = false, onAdopt }: { htxCode: string; variant?: 'officer'; canLabel?: boolean; onAdopt?: (file: { key: string; name: string }) => void }) {
  const root = documentRoot(htxCode)
  const categories = [
    ...CATEGORIES.map(cat => ({ ...cat, id: `${root}${cat.id}` })),
    { id: MARKET_REPORTS_ROOT, name: 'Báo cáo thị trường', description: 'Báo cáo dùng chung, chỉ đọc' },
  ]
  const [activeCategory, setActiveCategory] = useState(categories[0].id)
  const isReadOnly = activeCategory === MARKET_REPORTS_ROOT
  const [currentPath, setCurrentPath] = useState(categories[0].id)
  const [documents, setDocuments] = useState<DocumentItem[]>([])
  const [hasLiveDocuments, setHasLiveDocuments] = useState(false)
  const [isLoading, setIsLoading] = useState(false)
  const [loadFailed, setLoadFailed] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [isSavingLabel, setIsSavingLabel] = useState(false)
  const [labelError, setLabelError] = useState<string | null>(null)
  const showClassification = canLabel && variant !== 'officer' && !isReadOnly
  // Officers press a figure to see only the files or only the folders; pressing it again shows both.
  const [kind, setKind] = useState<'file' | 'dir' | null>(null)
  
  // Modals
  const [isUploadModalOpen, setIsUploadModalOpen] = useState(false)
  const [isNewFolderModalOpen, setIsNewFolderModalOpen] = useState(false)
  
  // Upload states
  const [uploadFile, setUploadFile] = useState<File | null>(null)
  const [isUploading, setIsUploading] = useState(false)
  const [uploadProgress, setUploadProgress] = useState(0)
  const [uploadError, setUploadError] = useState<string | null>(null)
  
  // New folder state
  const [newFolderName, setNewFolderName] = useState('')
  const [folderError, setFolderError] = useState<string | null>(null)


  const fetchDocuments = useCallback(async (path: string) => {
    setIsLoading(true)
    setHasLiveDocuments(false)
    setLoadFailed(false)
    try {
      const res = await fetch(`/api/documents?path=${encodeURIComponent(path)}`)

      if (res.ok) {
        const json = await res.json()
        const items: DocumentItem[] = (json.data?.documents || []).map((item: any) => ({
          id: item.key || item.name,
          name: item.name,
          size: item.size || 0,
          uploadDate: item.uploadDate ? new Date(item.uploadDate) : new Date(),
          key: item.key,
          isDir: item.isDir || item.key?.endsWith('/') || false,
          tags: [],
          privacy: 'N\u1ed9i b\u1ed9 HTX' as const,
          classification: item.classification,
        }))
        
        let filtered = items
        if (searchQuery) {
          filtered = items.filter(doc => doc.name.toLowerCase().includes(searchQuery.toLowerCase()))
        }
        setDocuments(filtered)
        setHasLiveDocuments(true)
      } else {
        setHasLiveDocuments(false)
        setDocuments([])
        setLoadFailed(true)
      }
    } catch {
      setHasLiveDocuments(false)
      setDocuments([])
      setLoadFailed(true)
    } finally {
      setIsLoading(false)
    }
  }, [searchQuery])

  // Fetch documents on load, when path changes, or when search query changes
  useEffect(() => {
    fetchDocuments(currentPath)
  }, [currentPath, fetchDocuments])

  const handleCategorySelect = (categoryId: string) => {
    setActiveCategory(categoryId)
    setCurrentPath(categoryId)
    setSearchQuery('')
  }

  const handleFolderClick = (key: string) => {
    setCurrentPath(key)
    setSearchQuery('')
  }

  const handleBreadcrumbClick = () => {
    setCurrentPath(activeCategory)
    setSearchQuery('')
  }

  const handleAction = async (key: string, download: boolean) => {
    try {
      const res = await fetch(`/api/documents/url?key=${encodeURIComponent(key)}&download=${download}`)
      if (res.ok) {
        const json = await res.json()
        const url = json.data?.url
        if (url) {
          window.open(url, '_blank')
        }
      } else if (res.status === 403) {
        alert('Anh/chị không có quyền truy cập tài liệu này.')
      } else {
        alert('Không thể truy cập tài liệu. MinIO có thể chưa khởi động.')
      }
    } catch {
      alert('Lỗi kết nối. Vui lòng thử lại.')
    }
  }

  const changeClassification = async (doc: DocumentItem, classification: DocumentLevel) => {
    setLabelError(null)
    setIsSavingLabel(true)
    try {
      const res = await fetch('/api/documents/label', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key: doc.key, classification }),
      })
      if (!res.ok) throw new Error('Label update failed')
      setDocuments(items => items.map(item => documentLabelKey(item.key) === doc.key ? { ...item, classification } : item))
    } catch {
      setLabelError(`Không lưu được nhãn cho ${doc.name}. Vui lòng thử lại.`)
    } finally {
      setIsSavingLabel(false)
    }
  }
  
  const handleMoveAction = (key: string) => {
    alert(`Tính năng di chuyển tài liệu đang phát triển: ${key}`)
  }

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!uploadFile) return

    setIsUploading(true)
    setUploadProgress(0)
    setUploadError(null)
    
    try {
      // Step 1: Get pre-signed upload URL from API
      setUploadProgress(10)
      const res = await fetch('/api/documents/upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fileName: uploadFile.name,
          pathPrefix: currentPath,
          contentType: uploadFile.type || 'application/octet-stream',
        }),
      })
      
      if (!res.ok) {
        const code = (await res.json().catch(() => null))?.error?.code
        if (code === 'DOCUMENT_EXISTS') throw new Error('Đã có tệp cùng tên trong thư mục này. Hãy đổi tên tệp rồi tải lên lại.')
        if (code === 'DOCUMENT_TYPE_NOT_ALLOWED') throw new Error('Loại tệp này không được phép tải lên.')
        if (code === 'DOCUMENT_NAME_TOO_LONG') throw new Error('Tên tệp quá dài. Hãy rút ngắn tên tệp rồi tải lên lại.')
        if (code === 'DOCUMENT_NAME_RESERVED') throw new Error('Tên .folder được dành cho thư mục. Hãy đổi tên tệp rồi tải lên lại.')
        throw new Error('Không thể tạo URL tải lên')
      }
      
      const json = await res.json()
      const grant = json.data
      if (!grant?.uploadUrl) throw new Error('Không nhận được URL tải lên')
      
      // Step 2: Upload file directly to MinIO with the POST policy
      setUploadProgress(30)
      const putRes = await postToStorage(grant, uploadFile)
      
      if (!putRes.ok) throw new Error('Tải lên thất bại')
      
      setUploadProgress(100)
      setTimeout(() => {
        setIsUploadModalOpen(false)
        setUploadFile(null)
        setIsUploading(false)
        setUploadProgress(0)
        fetchDocuments(currentPath)
      }, 500)
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Lỗi khi tải lên. Vui lòng thử lại.')
      setIsUploading(false)
    }
  }
  
  const handleCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!newFolderName.trim()) return
    
    setFolderError(null)
    try {
      // Create a folder by uploading a placeholder object with trailing slash
      const folderKey = `${currentPath}${newFolderName.trim()}/`
      const res = await fetch('/api/documents/upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fileName: '.folder',
          pathPrefix: folderKey,
          contentType: FOLDER_MARKER_TYPE,
        }),
      })
      const grant = res.ok ? (await res.json()).data : null
      if (!grant?.uploadUrl) throw new Error('no upload URL')
      const putRes = await postToStorage(grant, new Blob(['']))
      if (!putRes.ok) throw new Error('POST failed')
    } catch {
      setFolderError('Không thể tạo thư mục. Vui lòng thử lại.')
      return
    }
    
    setNewFolderName('')
    setIsNewFolderModalOpen(false)
    fetchDocuments(currentPath)
  }

  const formatSize = (bytes: number) => {
    if (bytes === 0) return '-'
    const k = 1024
    const sizes = ['Bytes', 'KB', 'MB', 'GB']
    const i = Math.floor(Math.log(bytes) / Math.log(k))
    return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i]
  }

  return (
    <div className={`${styles.container}${variant === 'officer' || canLabel ? ` ${styles.responsive}` : ''}`}>
      <PageHeader
        icon={<Folder size={28} />}
        title="Kho tài liệu P.A.R.A"
        description="Tài liệu của HTX theo cấu trúc Projects, Areas, Resources, Archives"
        actions={!isReadOnly ? (
          <>
            <Button onClick={() => { setFolderError(null); setIsNewFolderModalOpen(true) }} variant="secondary">
              <Plus size={18} aria-hidden="true" />
              Thư mục mới
            </Button>
            <Button onClick={() => {
              setUploadError(null)
              setUploadProgress(0)
              setIsUploadModalOpen(true)
            }}>
              <Upload size={18} aria-hidden="true" />
              Tải tài liệu lên
            </Button>
          </>
        ) : undefined}
      />

      {variant === 'officer' && !isLoading && hasLiveDocuments && <Stats items={[
        { label: 'Tài liệu đang hiển thị', value: documents.filter(doc => !doc.isDir).length, icon: <FileText />, active: kind === 'file', onSelect: () => setKind(kind === 'file' ? null : 'file') },
        { label: 'Thư mục đang hiển thị', value: documents.filter(doc => doc.isDir).length, icon: <Folder />, active: kind === 'dir', onSelect: () => setKind(kind === 'dir' ? null : 'dir') },
      ]} />}

      <div className={styles.content}>
        <div className={styles.sidebar}>
          {categories.map(cat => (
            <button
              key={cat.id}
              className={`${styles.categoryBtn} ${activeCategory === cat.id ? styles.active : ''}`}
              onClick={() => handleCategorySelect(cat.id)}
            >
              <Folder size={18} />
              {cat.name}
            </button>
          ))}
        </div>

        <div className={styles.mainPanel}>
          <div className={styles.panelHeader}>
            <div className="flex items-center gap-2 flex-1">
              <button 
                onClick={handleBreadcrumbClick}
                className="text-primary font-medium hover:underline cursor-pointer"
              >
                {categories.find(c => c.id === activeCategory)?.name}
              </button>
              {currentPath !== activeCategory && (
                <>
                  <ChevronRight size={16} className="text-ink-tertiary" />
                  <span className="text-ink-secondary font-medium">
                    {currentPath.replace(activeCategory, '').replace(/\/$/, '')}
                  </span>
                </>
              )}
            </div>
            
            <div className={styles.searchBox}>
              <Search size={16} className="text-ink-tertiary" />
              <input 
                type="text" 
                placeholder="Tìm tài liệu, thư mục..." 
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
              />
            </div>
          </div>

          {showClassification && labelError && <div className={styles.labelError} role="alert">{labelError}</div>}
          <div className={styles.fileList}>
            {isLoading ? (
              <div className={styles.emptyState}>Đang tải...</div>
            ) : loadFailed ? (
              <div className={styles.emptyState} role="alert">Không tải được tài liệu. Vui lòng thử lại.</div>
            ) : documents.length === 0 ? (
              <div className={styles.emptyState}>Không có tài liệu nào</div>
            ) : (
              <table className={`${styles.table}${showClassification ? ` ${styles.classifiedTable}` : ''}`}>
                <thead>
                  <tr>
                    <th>Tên</th>
                    <th>{showClassification ? 'Phân loại' : 'Nhãn & Phân quyền'}</th>
                    <th>Kích thước</th>
                    <th>Ngày cập nhật</th>
                    <th style={{ textAlign: 'right' }}>Thao tác</th>
                  </tr>
                </thead>
                <tbody>
                  {documents.filter(doc => !kind || (kind === 'dir') === Boolean(doc.isDir)).map(doc => (
                    <tr key={doc.key} className={doc.isDir ? styles.isDir : ''}>
                      <td>
                        {doc.isDir ? (
                          <div 
                            className={`${styles.fileNameCell} cursor-pointer hover:text-primary`}
                            onClick={() => handleFolderClick(doc.key)}
                          >
                            <Folder className={styles.icon} />
                            {doc.name}
                          </div>
                        ) : (
                          <div className={styles.fileNameCell}>
                            <FileText className={styles.icon} />
                            {doc.name}
                          </div>
                        )}
                      </td>
                      <td>
                        {showClassification ? (!doc.isDir && (doc.key === documentLabelKey(doc.key) ? (
                          <select
                            className={styles.classificationSelect}
                            aria-label={`Phân loại ${doc.name}`}
                            value={doc.classification ?? ''}
                            disabled={isSavingLabel}
                            onChange={e => void changeClassification(doc, e.target.value as DocumentLevel)}
                          >
                            <option value="" disabled>{classificationNames[levelOf(doc.key)]} (mặc định)</option>
                            {DOCUMENT_LEVELS.map(level => <option key={level} value={level}>{classificationNames[level]}</option>)}
                          </select>
                        ) : classificationNames[levelOf(documentLabelKey(doc.key), doc.classification)])) : <div className={styles.metaCell}>
                          <div className={styles.privacyBadge} data-privacy={doc.privacy}>
                            <Shield size={12} /> {doc.privacy}
                          </div>
                          {doc.tags.map(tag => (
                            <span key={tag} className={styles.tag}>
                              <Tag size={12} /> {tag}
                            </span>
                          ))}
                        </div>}
                      </td>
                      <td>{formatSize(doc.size)}</td>
                      <td>{doc.isDir ? '-' : doc.uploadDate.toLocaleDateString('vi-VN')}</td>
                      <td>
                        <div className={styles.actions}>
                          {!doc.isDir && (
                            <>
                              <Button variant="text" onClick={() => handleAction(doc.key, false)} title="Xem">
                                <Eye size={18} />
                              </Button>
                              <Button variant="text" onClick={() => handleAction(doc.key, true)} title="Tải về">
                                <Download size={18} />
                              </Button>
                            </>
                          )}
                          {onAdopt && !isReadOnly && !doc.isDir && doc.key === documentLabelKey(doc.key) && (
                            <Button variant="text" onClick={() => onAdopt({ key: doc.key, name: doc.name })} title="Nhận nuôi thành tài liệu quản lý" aria-label={`Nhận nuôi ${doc.name}`}>
                              <FolderPlus size={18} />
                            </Button>
                          )}
                          {!isReadOnly && (
                            <Button variant="text" onClick={() => handleMoveAction(doc.key)} title="Di chuyển">
                              <FolderInput size={18} />
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </div>

      {/* Upload Modal */}
      <Modal
        isOpen={isUploadModalOpen}
        onClose={() => !isUploading && setIsUploadModalOpen(false)}
        title="Tải tài liệu lên"
      >
        <form onSubmit={handleUpload}>
          <div className={styles.formGroup}>
            <label>Thư mục đích</label>
            <input type="text" value={currentPath} disabled className="bg-muted" />
          </div>
          <div className={styles.formGroup}>
            <label>Chọn file</label>
            <input 
              type="file" 
              onChange={e => {
                setUploadFile(e.target.files?.[0] || null)
                setUploadError(null)
              }}
              required
              disabled={isUploading}
            />
          </div>
          
          {isUploading && (
            <div className={styles.progressContainer}>
              <div className="flex justify-between text-sm mb-1">
                <span>Đang tải lên...</span>
                <span>{uploadProgress}%</span>
              </div>
              <div className={styles.progressBarBg}>
                <div className={styles.progressBarFill} style={{ width: `${uploadProgress}%` }} />
              </div>
            </div>
          )}
          
          {uploadError && (
             <div className={styles.errorAlert}>
               {uploadError}
             </div>
          )}
          
          <div className="flex justify-end gap-3 mt-6">
            <Button variant="secondary" onClick={() => setIsUploadModalOpen(false)} disabled={isUploading} type="button">
              Hủy
            </Button>
            {uploadError ? (
              <Button type="submit" disabled={!uploadFile || isUploading}>
                Thử lại
              </Button>
            ) : (
              <Button type="submit" disabled={!uploadFile || isUploading}>
                {isUploading ? 'Đang tải...' : 'Tải lên'}
              </Button>
            )}
          </div>
        </form>
      </Modal>
      
      {/* New Folder Modal */}
      <Modal
        isOpen={isNewFolderModalOpen}
        onClose={() => setIsNewFolderModalOpen(false)}
        title="Tạo thư mục mới"
      >
        <form onSubmit={handleCreateFolder}>
          <div className={styles.formGroup}>
            <label>Tên thư mục</label>
            <input 
              type="text" 
              value={newFolderName}
              onChange={e => setNewFolderName(e.target.value)}
              placeholder="VD: Tai lieu 2026"
              autoFocus
              required
            />
          </div>
          {folderError && (
            <div className={styles.errorAlert}>
              {folderError}
            </div>
          )}
          <div className="flex justify-end gap-3 mt-6">
            <Button variant="secondary" onClick={() => setIsNewFolderModalOpen(false)} type="button">
              Hủy
            </Button>
            <Button type="submit" disabled={!newFolderName.trim()}>
              Tạo mới
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  )
}
