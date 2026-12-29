import React from 'react';

export default function Pagination({ page, totalPages, total, limit, onPageChange, onLimitChange }) {
  const start = total === 0 ? 0 : (page - 1) * limit + 1;
  const end = Math.min(page * limit, total);

  return (
    <div className="pagination">
      <span>
        Showing {start}–{end} of {total}
      </span>

      <div className="pagination-controls">
        {onLimitChange && (
          <select
            className="select"
            style={{ width: 'auto', padding: '4px 8px' }}
            value={limit}
            aria-label="Rows per page"
            onChange={(e) => onLimitChange(Number(e.target.value))}
          >
            <option value={25}>25 / page</option>
            <option value={50}>50 / page</option>
            <option value={100}>100 / page</option>
            <option value={200}>200 / page</option>
          </select>
        )}

        <button
          type="button"
          className="btn btn-sm"
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
        >
          Previous
        </button>

        <span className="small">
          Page {page} of {totalPages}
        </span>

        <button
          type="button"
          className="btn btn-sm"
          disabled={page >= totalPages}
          onClick={() => onPageChange(page + 1)}
        >
          Next
        </button>
      </div>
    </div>
  );
}
