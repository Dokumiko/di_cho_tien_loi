/**
 * Kiểu trạng thái biểu đồ số liệu của Giám sát (UI-20): EMPTY/MISSING không bao giờ vẽ 0% giả.
 */

export type MetricChartStatus = 'AVAILABLE' | 'EMPTY' | 'MISSING' | 'PARTIAL';
