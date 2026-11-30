import { useState, useEffect, useMemo } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
    faClock,
    faCalendarDays,
    faLocationDot,
    faPhone,
    faBuilding,
    faCheckCircle,
    faCircleDot,
    faCreditCard,
    faBroom,
    faUserCheck,
    faRoute,
    faHourglassHalf,
    faStar,
    faShieldHalved,
    faFileInvoice,
    faCheck,
    faRotateLeft
} from '@fortawesome/free-solid-svg-icons';
import { bookingApi, refundApi, reviewApi } from '../services/api';
import { createVNPayPayment } from '../services/paymentService';
import './CustomerBookingsView.css';

function formatPrice(amount) {
    if (amount == null || amount === '') return 'Chưa có dữ liệu';
    return Number(amount).toLocaleString('vi-VN') + 'đ';
}

const STATUS_CONFIG = {
    PENDING_PAYMENT: {
        label: 'Chờ thanh toán',
        color: '#f59e0b',
        bgColor: '#fef3c7',
        stepIndex: 0,
        desc: 'Đơn đang chờ thanh toán.'
    },
    PENDING_PROVIDER: {
        label: 'Chờ đối tác tiếp nhận',
        color: '#3b82f6',
        bgColor: '#eff6ff',
        stepIndex: 1,
        desc: 'Đơn đang chờ đối tác tiếp nhận.'
    },
    CONFIRMED: {
        label: 'Đối tác đã xác nhận',
        color: '#2563eb',
        bgColor: '#dbeafe',
        stepIndex: 1,
        desc: 'Đối tác đã xác nhận đơn hàng.'
    },
    ASSIGNED: {
        label: 'Đã phân công nhân sự',
        color: '#6366f1',
        bgColor: '#e0e7ff',
        stepIndex: 2,
        desc: 'Đơn hàng đã được phân công nhân sự.'
    },
    EN_ROUTE: {
        label: 'Nhân viên đang di chuyển',
        color: '#8b5cf6',
        bgColor: '#ede9fe',
        stepIndex: 3,
        desc: 'Nhân viên đang di chuyển đến địa chỉ thực hiện dịch vụ.'
    },
    IN_PROGRESS: {
        label: 'Đang thực hiện dịch vụ',
        color: '#0284c7',
        bgColor: '#e0f2fe',
        stepIndex: 4,
        desc: 'Dịch vụ đang được thực hiện.'
    },
    PENDING_COMPLETION: {
        label: 'Chờ khách hàng nghiệm thu',
        color: '#ea580c',
        bgColor: '#ffedd5',
        stepIndex: 5,
        desc: 'Đơn đang chờ khách hàng xác nhận hoàn thành.'
    },
    COMPLETED: {
        label: 'Hoàn thành dịch vụ',
        color: '#059669',
        bgColor: '#d1fae5',
        stepIndex: 5,
        desc: 'Đơn hàng đã hoàn thành.'
    },
    CANCELLED: {
        label: 'Đã hủy',
        color: '#dc2626',
        bgColor: '#fee2e2',
        stepIndex: -1,
        desc: 'Đơn hàng đã bị hủy.'
    },
    REJECTED: {
        label: 'Đối tác từ chối',
        color: '#991b1b',
        bgColor: '#fee2e2',
        stepIndex: -1,
        desc: 'Đối tác đã từ chối đơn hàng.'
    },
    EXPIRED: {
        label: 'Đã hết hạn',
        color: '#64748b',
        bgColor: '#f1f5f9',
        stepIndex: -1,
        desc: 'Đơn hàng đã hết hạn.'
    }
};

const TIMELINE_STEPS = [
    { title: 'Tạo đơn', icon: faClock },
    { title: 'Đối tác tiếp nhận', icon: faBuilding },
    { title: 'Phân công nhân viên', icon: faUserCheck },
    { title: 'Đang di chuyển', icon: faRoute },
    { title: 'Đang thực hiện', icon: faBroom },
    { title: 'Hoàn tất', icon: faCheckCircle }
];

function formatDate(value) {
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleString('vi-VN');
}

function toDateKey(date) {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function formatDateOnly(value) {
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleDateString('vi-VN');
}

function mapHistory(statusHistory) {
    if (!Array.isArray(statusHistory)) return [];

    return statusHistory.map(item => ({
        time: formatDate(item.createdAt),
        actor: item.changedByName || '',
        text: item.note || [
            item.oldStatus || '',
            item.newStatus || ''
        ].filter(Boolean).join(' → ')
    }));
}

function mapBooking(booking) {
    return {
        id: booking.bookingCode || String(booking.id),
        dbId: booking.id,
        scheduledStartIso: booking.scheduledStart || '',
        version: booking.version,
        providerId: booking.partnerId ?? null,
        providerName: booking.partnerName || '',
        providerPhone: booking.partnerPhone || '',
        status: booking.status || '',
        createdAt: formatDate(booking.createdAt),
        customer: {
            fullName: booking.customerName || '',
            phone: booking.customerPhone || ''
        },
        address: {
            formattedAddress: booking.fullAddress || '',
            lat: booking.latitude != null ? Number(booking.latitude) : null,
            lng: booking.longitude != null ? Number(booking.longitude) : null
        },
        cleaner: booking.cleanerName
            ? {
                name: booking.cleanerName,
                phone: booking.cleanerPhone || '',
                avatar: booking.cleanerAvatar || '',
                rating: booking.cleanerRating ?? null,
                completedJobs: booking.cleanerCompletedJobs ?? null
            }
            : null,
        schedule: {
            date: formatDateOnly(booking.scheduledStart),
            startTime: booking.scheduledStart
                ? booking.scheduledStart.split('T')[1]?.substring(0, 5) || ''
                : '',
            endTime: booking.scheduledEnd
                ? booking.scheduledEnd.split('T')[1]?.substring(0, 5) || ''
                : '',
            durationHours: booking.durationHours ?? null
        },
        items: Array.isArray(booking.items)
            ? booking.items.map(item => ({
                serviceId: item.serviceId,
                serviceName: item.serviceName || '',
                packageId: item.packageId ?? null,
                packageName: item.packageName || '',
                quantity: item.quantity ?? null,
                unitPrice: item.unitPrice ?? null,
                estimatedPrice: item.totalPrice ?? null,
                notes: item.note || ''
            }))
            : [],
        pricing: {
            subtotal: booking.subtotal ?? null,
            discount: booking.discountAmount ?? null,
            pointsDiscount: booking.pointsDiscount ?? null,
            platformFee: booking.platformFee ?? 0,
            totalAmount: booking.totalAmount ?? null
        },
        paymentMethod: booking.paymentMethod || '',
        paymentStatus: booking.paymentStatus || '',
        paymentRecords: Array.isArray(booking.paymentRecords) ? booking.paymentRecords : [],
        refundRecords: Array.isArray(booking.refundRecords) ? booking.refundRecords : [],
        history: mapHistory(booking.statusHistory)
    };
}

export default function CustomerBookingsView() {
    const navigate = useNavigate();
    const [searchParams] = useSearchParams();
    const highlightId = searchParams.get('id');

    const [bookings, setBookings] = useState([]);
    const [myRefunds, setMyRefunds] = useState([]);
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState('');
    const [filterTab, setFilterTab] = useState('ALL');
    const [selectedBookingId, setSelectedBookingId] = useState(highlightId || '');
    const [showReviewModal, setShowReviewModal] = useState(false);
    const [ratingScore, setRatingScore] = useState(5);
    const [ratingComment, setRatingComment] = useState('');
    const [reviewableServices, setReviewableServices] = useState([]);
    const [selectedReviewServiceId, setSelectedReviewServiceId] = useState('');
    const [reviewSubmitting, setReviewSubmitting] = useState(false);
    const [reviewError, setReviewError] = useState('');
    const [actionFeedback, setActionFeedback] = useState('');
    const [feedbackType, setFeedbackType] = useState('success');
    const [showRefundModal, setShowRefundModal] = useState(false);
    const [refundReason, setRefundReason] = useState('');
    const [refundLoading, setRefundLoading] = useState(false);
    const [rescheduleDate, setRescheduleDate] = useState('');
    const [rescheduleTime, setRescheduleTime] = useState('');
    const [rescheduleSlots, setRescheduleSlots] = useState([]);
    const [rescheduleCalendar, setRescheduleCalendar] = useState({});
    const [rescheduleMonth, setRescheduleMonth] = useState(() => new Date(new Date().getFullYear(), new Date().getMonth(), 1));
    const [rescheduleAvailabilityLoading, setRescheduleAvailabilityLoading] = useState(false);
    const [rescheduleLoading, setRescheduleLoading] = useState(false);
    const [actionLoading, setActionLoading] = useState(false);
    const [paymentLoading, setPaymentLoading] = useState(false);
    const [showCancelModal, setShowCancelModal] = useState(false);
    const [cleanerWorkLogs, setCleanerWorkLogs] = useState([]);
    const [cleanerWorkLogsLoading, setCleanerWorkLogsLoading] = useState(false);
    const [cleanerWorkLogsError, setCleanerWorkLogsError] = useState('');

    const showFeedback = (message, type = 'success') => {
        setFeedbackType(type);
        setActionFeedback(message);
    };

    const loadBookings = async () => {
        setLoading(true);
        setLoadError('');

        const token =
            sessionStorage.getItem('accessToken') ||
            localStorage.getItem('accessToken');

        if (!token) {
            setBookings([]);
            setLoadError('Vui lòng đăng nhập để xem lịch sử đặt dịch vụ.');
            setLoading(false);
            return;
        }

        try {
            const response = await bookingApi.getMyBookings();

            if (!Array.isArray(response)) {
                throw new Error('Dữ liệu lịch sử đơn hàng từ backend không hợp lệ.');
            }

            const mapped = response.map(mapBooking);
            setBookings(mapped);
            refundApi.getMyRefunds().then(setMyRefunds).catch(() => {});

            if (highlightId) {
                const matched = mapped.find(
                    booking =>
                        String(booking.dbId) === String(highlightId) ||
                        booking.id === highlightId
                );

                if (matched) setSelectedBookingId(matched.id);
            }
        } catch (error) {
            setBookings([]);
            setLoadError(
                error.message || 'Không thể tải lịch sử đặt dịch vụ.'
            );
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        loadBookings();
    }, []);

    useEffect(() => {
        const refreshBookingStatuses = async () => {
            try {
                const response = await bookingApi.getMyBookings();
                if (Array.isArray(response)) setBookings(response.map(mapBooking));
            } catch {
                // Keep the current order list when a background refresh fails.
            }
        };
        const onCustomerNotification = event => {
            if (String(event.detail?.referenceType || '').toUpperCase() === 'BOOKING') {
                refreshBookingStatuses();
            }
        };
        const timer = window.setInterval(refreshBookingStatuses, 60_000);
        window.addEventListener('focus', refreshBookingStatuses);
        window.addEventListener('cleanmate:customer-notification', onCustomerNotification);

        return () => {
            window.clearInterval(timer);
            window.removeEventListener('focus', refreshBookingStatuses);
            window.removeEventListener('cleanmate:customer-notification', onCustomerNotification);
        };
    }, []);

    const selectedBooking = useMemo(() => {
        return bookings.find(booking => booking.id === selectedBookingId)
            || bookings.find(booking =>
                String(booking.dbId) === String(highlightId)
            )
            || bookings[0]
            || null;
    }, [bookings, selectedBookingId, highlightId]);

    useEffect(() => {
        if (!selectedBooking?.dbId) {
            setCleanerWorkLogs([]);
            return undefined;
        }

        let active = true;
        setCleanerWorkLogs([]);
        setCleanerWorkLogsLoading(true);
        setCleanerWorkLogsError('');
        bookingApi.getCustomerWorkLogs(selectedBooking.dbId)
            .then(logs => {
                if (active) setCleanerWorkLogs(Array.isArray(logs) ? logs : []);
            })
            .catch(error => {
                if (active) {
                    setCleanerWorkLogs([]);
                    setCleanerWorkLogsError(error.message || 'Không thể tải cập nhật từ nhân viên.');
                }
            })
            .finally(() => {
                if (active) setCleanerWorkLogsLoading(false);
            });

        return () => { active = false; };
    }, [selectedBooking?.dbId]);

    const selectedRefund = myRefunds.find(
        refund => String(refund.bookingId) === String(selectedBooking?.dbId)
    ) || null;

    const rescheduleCalendarDays = useMemo(() => {
        const first = new Date(rescheduleMonth.getFullYear(), rescheduleMonth.getMonth(), 1);
        const start = new Date(first);
        start.setDate(first.getDate() - ((first.getDay() + 6) % 7));
        return Array.from({ length: 42 }, (_, index) => {
            const date = new Date(start);
            date.setDate(start.getDate() + index);
            return date;
        });
    }, [rescheduleMonth]);

    useEffect(() => {
        if (!selectedBooking?.dbId || selectedBooking.status !== 'PENDING_PROVIDER') return;
        const start = selectedBooking.scheduledStartIso;
        setRescheduleDate(start?.slice(0, 10) || '');
        setRescheduleTime(start?.slice(11, 16) || '');
        const parsed = start ? new Date(start) : new Date();
        if (!Number.isNaN(parsed.getTime())) setRescheduleMonth(new Date(parsed.getFullYear(), parsed.getMonth(), 1));
    }, [selectedBooking?.dbId, selectedBooking?.scheduledStartIso, selectedBooking?.status]);

    useEffect(() => {
        if (!selectedBooking?.dbId || selectedBooking.status !== 'PENDING_PROVIDER'
            || !selectedBooking.providerId || !selectedBooking.items?.length) return undefined;
        const token = sessionStorage.getItem('accessToken') || localStorage.getItem('accessToken');
        if (!token) return undefined;
        const controller = new AbortController();
        const items = selectedBooking.items.map(item => ({
            serviceId: Number(item.serviceId),
            packageId: item.packageId ? Number(item.packageId) : null,
            quantity: Number(item.quantity) || 1
        }));
        setRescheduleAvailabilityLoading(true);
        bookingApi.getCalendarAvailability({
            partnerId: selectedBooking.providerId,
            dates: rescheduleCalendarDays.map(toDateKey),
            items,
            excludeBookingId: selectedBooking.dbId
        }, controller.signal).then(result => {
            if (!controller.signal.aborted) setRescheduleCalendar(result || {});
        }).catch(() => {
            if (!controller.signal.aborted) setRescheduleCalendar({});
        });
        if (rescheduleDate) {
            bookingApi.rescheduleAvailability({
                partnerId: selectedBooking.providerId,
                date: rescheduleDate,
                items,
                excludeBookingId: selectedBooking.dbId
            }, controller.signal).then(result => {
                if (!controller.signal.aborted) setRescheduleSlots(Array.isArray(result) ? result : []);
            }).catch(() => {
                if (!controller.signal.aborted) setRescheduleSlots([]);
            }).finally(() => {
                if (!controller.signal.aborted) setRescheduleAvailabilityLoading(false);
            });
        } else {
            setRescheduleSlots([]);
            setRescheduleAvailabilityLoading(false);
        }
        return () => controller.abort();
    }, [selectedBooking?.dbId, selectedBooking?.status, selectedBooking?.providerId,
        selectedBooking?.items, rescheduleDate, rescheduleCalendarDays]);

    useEffect(() => {
        if (
            selectedBooking &&
            selectedBooking.id !== selectedBookingId
        ) {
            setSelectedBookingId(selectedBooking.id);
        }
    }, [selectedBooking, selectedBookingId]);

    const filteredBookings = useMemo(() => {
        if (filterTab === 'ALL') return bookings;

        if (filterTab === 'ACTIVE') {
            return bookings.filter(booking =>
                ['ASSIGNED', 'EN_ROUTE', 'IN_PROGRESS', 'PENDING_COMPLETION']
                    .includes(booking.status)
            );
        }

        if (filterTab === 'PENDING') {
            return bookings.filter(booking =>
                ['PENDING_PAYMENT', 'PENDING_PROVIDER', 'CONFIRMED']
                    .includes(booking.status)
            );
        }

        if (filterTab === 'COMPLETED') {
            return bookings.filter(
                booking => booking.status === 'COMPLETED'
            );
        }

        if (filterTab === 'CANCELLED') {
            return bookings.filter(booking =>
                ['CANCELLED', 'REJECTED', 'EXPIRED']
                    .includes(booking.status)
            );
        }

        return bookings;
    }, [bookings, filterTab]);

    const statusObj = selectedBooking
        ? STATUS_CONFIG[selectedBooking.status] || {
        label: selectedBooking.status || 'Chưa có trạng thái',
        color: '#64748b',
        bgColor: '#f1f5f9',
        stepIndex: -1,
        desc: 'Trạng thái do backend trả về.'
    }
        : null;

    const updateBookingFromResponse = updated => {
        if (!updated?.id) return;

        setBookings(previous =>
            previous.map(booking =>
                String(booking.dbId) === String(updated.id)
                    ? {
                        ...booking,
                        status: updated.status ?? booking.status,
                        version: updated.version ?? booking.version,
                        paymentStatus: updated.paymentStatus ?? booking.paymentStatus,
                        paymentRecords: Array.isArray(updated.paymentRecords)
                            ? updated.paymentRecords
                            : booking.paymentRecords,
                        history: Array.isArray(updated.statusHistory)
                            ? mapHistory(updated.statusHistory)
                            : booking.history
                    }
                    : booking
            )
        );
    };

    const openReviewModalForBooking = booking => {
        setShowReviewModal(true);
        setRatingScore(5);
        setRatingComment('');
        setReviewError('');
        setReviewableServices([]);
        setSelectedReviewServiceId('');
        const serviceItems = Array.from(new Map(
            (booking.items || [])
                .filter(item => item.serviceId != null)
                .map(item => [String(item.serviceId), item])
        ).values());
        setReviewableServices(serviceItems);
        setSelectedReviewServiceId(serviceItems[0] ? String(serviceItems[0].serviceId) : '');
        if (serviceItems.length === 0) {
            setReviewError('Đơn hàng không có dịch vụ hợp lệ để gửi đánh giá.');
        }
    };

    const handleCustomerAcceptCompletion = async () => {
        if (!selectedBooking?.dbId || actionLoading) return;

        if (selectedBooking.status !== 'PENDING_COMPLETION') {
            showFeedback(
                'Đơn hàng không ở trạng thái chờ nghiệm thu.',
                'error'
            );
            return;
        }

        try {
            setActionLoading(true);
            setActionFeedback('');

            const updated = await bookingApi.executeAction(
                selectedBooking.dbId,
                {
                    action: 'CUSTOMER_ACCEPT',
                    note: 'Khách hàng xác nhận hoàn thành dịch vụ.',
                    version: selectedBooking.version
                }
            );

            updateBookingFromResponse(updated);
            if (selectedBooking.paymentMethod === 'CASH') {
                showFeedback('Đã nghiệm thu dịch vụ. Vui lòng xác nhận thanh toán tiền mặt để nhân viên đối chiếu.', 'success');
                return;
            }
            openReviewModalForBooking(updated.items?.length ? updated : selectedBooking);
        } catch (error) {
            showFeedback(
                error.message || 'Không thể xác nhận hoàn thành đơn hàng.',
                'error'
            );
        } finally {
            setActionLoading(false);
        }
    };

    const handleCustomerConfirmCashPayment = async () => {
        if (!selectedBooking?.dbId || actionLoading) return;
        try {
            setActionLoading(true);
            setActionFeedback('');
            const updated = await bookingApi.executeAction(selectedBooking.dbId, {
                action: 'CUSTOMER_CONFIRM_CASH_PAYMENT',
                note: 'Khách hàng xác nhận đã thanh toán tiền mặt cho nhân viên.',
                version: selectedBooking.version
            });
            updateBookingFromResponse(updated);
            showFeedback('Đã ghi nhận xác nhận thanh toán. Đơn sẽ hoàn thành sau khi nhân viên xác nhận đã nhận tiền.', 'success');
        } catch (error) {
            showFeedback(error.message || 'Không thể xác nhận thanh toán tiền mặt.', 'error');
        } finally {
            setActionLoading(false);
        }
    };

    const handleCustomerCancel = async () => {
        if (!selectedBooking?.dbId || actionLoading) return;

        const canCancel = [
            'PENDING_PAYMENT',
            'PENDING_PROVIDER',
            'CONFIRMED',
            'ASSIGNED'
        ].includes(selectedBooking.status);

        if (!canCancel) {
            showFeedback(
                'Đơn hàng không thể hủy ở trạng thái hiện tại.',
                'error'
            );
            return;
        }

        setShowCancelModal(true);
    };

    const confirmCustomerCancel = async () => {
        if (!selectedBooking?.dbId || actionLoading) return;

        try {
            setActionLoading(true);
            setActionFeedback('');

            const updated = await bookingApi.executeAction(
                selectedBooking.dbId,
                {
                    action: 'CANCEL',
                    note: 'Khách hàng yêu cầu hủy đơn.',
                    version: selectedBooking.version
                }
            );

            updateBookingFromResponse(updated);
            setShowCancelModal(false);
            showFeedback('Đã gửi yêu cầu hủy đơn đến backend.', 'success');
        } catch (error) {
            showFeedback(
                error.message || 'Không thể hủy đơn ở trạng thái hiện tại.',
                'error'
            );
        } finally {
            setActionLoading(false);
        }
    };

    const handlePayPendingBooking = async () => {
        if (!selectedBooking?.dbId || paymentLoading) return;
        setPaymentLoading(true);
        setActionFeedback('');
        try {
            const data = await createVNPayPayment(selectedBooking.dbId);
            if (!data?.txnRef || !data?.paymentUrl) {
                throw new Error('Không nhận được thông tin chuyển đến cổng thanh toán.');
            }
            sessionStorage.setItem('pendingPaymentRef', data.txnRef);
            window.location.assign(data.paymentUrl);
        } catch (error) {
            showFeedback(error.message || 'Không thể tạo giao dịch thanh toán.', 'error');
            setPaymentLoading(false);
        }
    };

    const handleReschedule = async () => {
        const scheduledStart = rescheduleDate && rescheduleTime
            ? `${rescheduleDate}T${rescheduleTime}:00`
            : '';
        if (!selectedBooking?.dbId || !scheduledStart || rescheduleLoading) return;
        try {
            setRescheduleLoading(true);
            const updated = await bookingApi.reschedulePendingBooking(
                selectedBooking.dbId, scheduledStart
            );
            setBookings(current => current.map(item => String(item.dbId) === String(updated.id)
                ? mapBooking(updated) : item));
            showFeedback('Lịch hẹn đã được cập nhật.', 'success');
        } catch (error) {
            showFeedback(error.message || 'Không thể đổi lịch đơn hàng.', 'error');
        } finally {
            setRescheduleLoading(false);
        }
    };

    const handleRequestRefund = async () => {
        if (refundLoading) return;

        if (!selectedBooking?.dbId) {
            showFeedback(
                'Không tìm thấy ID đơn hàng từ database.',
                'error'
            );
            return;
        }

        if (!['CANCELLED', 'REJECTED', 'EXPIRED'].includes(selectedBooking.status)) {
            showFeedback(
                'Chỉ đơn đã hủy, bị từ chối hoặc hết hạn mới có thể gửi yêu cầu hoàn tiền.',
                'error'
            );
            return;
        }

        if (selectedBooking.paymentStatus !== 'PAID') {
            showFeedback('Đơn hàng chưa có thanh toán thành công để hoàn tiền.', 'error');
            return;
        }

        if (!refundReason.trim()) {
            showFeedback('Vui lòng nhập lý do yêu cầu hoàn tiền.', 'error');
            return;
        }

        try {
            setRefundLoading(true);
            setActionFeedback('');

            const createdRefund = await refundApi.requestRefund(
                selectedBooking.dbId,
                refundReason.trim()
            );
            setMyRefunds(current => [createdRefund, ...current.filter(item => item.id !== createdRefund.id)]);

            setShowRefundModal(false);
            setRefundReason('');

            showFeedback(
                'Đã gửi yêu cầu hoàn tiền. Vui lòng chờ hệ thống xét duyệt.',
                'success'
            );
        } catch (error) {
            showFeedback(
                error.message || 'Không thể gửi yêu cầu hoàn tiền.',
                'error'
            );
        } finally {
            setRefundLoading(false);
        }
    };

    const handleSubmitReview = async event => {
        event.preventDefault();
        const serviceId = Number(selectedReviewServiceId);
        const comment = ratingComment.trim();
        if (!serviceId || !comment || reviewSubmitting) return;

        setReviewSubmitting(true);
        setReviewError('');
        try {
            await reviewApi.createServiceReview(serviceId, {
                rating: ratingScore,
                comment
            });
            setShowReviewModal(false);
            navigate(`/service-detail/${serviceId}#service-reviews`);
        } catch (error) {
            setReviewError(error.message || 'Không thể gửi đánh giá.');
        } finally {
            setReviewSubmitting(false);
        }
    };

    const selectedCashPaymentStatus = selectedBooking?.paymentRecords
        ?.find(payment => String(payment.provider || '').toUpperCase() === 'CASH')
        ?.status?.toUpperCase();

    return (
        <div className="customer-bookings-view-root">
            <div className="view-header-bar">
                <div>
                    <h2>Đơn hàng của tôi & Tiến độ dịch vụ</h2>
                    <p>Theo dõi đơn hàng và trạng thái dịch vụ từ hệ thống.</p>
                </div>
                <button
                    type="button"
                    className="refresh-bookings-button"
                    onClick={loadBookings}
                    disabled={loading}
                    aria-label={loading ? 'Đang tải đơn hàng' : 'Tải lại đơn hàng'}
                    title={loading ? 'Đang tải đơn hàng' : 'Tải lại đơn hàng'}
                >
                    <FontAwesomeIcon
                        icon={faRotateLeft}
                        className={loading ? 'is-loading' : ''}
                    />
                </button>
            </div>

            {loadError && (
                <div className="view-alert-error" role="alert">
                    {loadError}
                </div>
            )}

            {actionFeedback && (
                <div
                    className={
                        feedbackType === 'error'
                            ? 'view-alert-error'
                            : 'view-alert-success'
                    }
                    role="status"
                >
                    <FontAwesomeIcon icon={faCheckCircle} />
                    <span>{actionFeedback}</span>
                    <button
                        type="button"
                        onClick={() => setActionFeedback('')}
                        aria-label="Đóng thông báo"
                    >
                        ×
                    </button>
                </div>
            )}

            <div className="view-filter-tabs">
                {[
                    ['ALL', `Tất cả (${bookings.length})`],
                    ['ACTIVE', 'Đang thực hiện'],
                    ['PENDING', 'Chờ xử lý'],
                    ['COMPLETED', 'Đã hoàn thành'],
                    ['CANCELLED', 'Đã hủy / Từ chối']
                ].map(([value, label]) => (
                    <button
                        key={value}
                        type="button"
                        className={`tab-btn ${filterTab === value ? 'active' : ''}`}
                        onClick={() => setFilterTab(value)}
                    >
                        {label}
                    </button>
                ))}
            </div>

            {loading ? (
                <div className="empty-bookings-box">
                    <FontAwesomeIcon icon={faHourglassHalf} className="empty-icon" />
                    <p>Đang tải lịch sử đơn hàng...</p>
                </div>
            ) : (
                <div className="view-content-grid">
                    <div className="view-list-pane">
                        {filteredBookings.length === 0 ? (
                            <div className="empty-bookings-box">
                                <FontAwesomeIcon
                                    icon={faHourglassHalf}
                                    className="empty-icon"
                                />
                                <p>Không có đơn hàng trong danh sách này.</p>
                            </div>
                        ) : (
                            filteredBookings.map(booking => {
                                const config = STATUS_CONFIG[booking.status] || {
                                    label: booking.status || 'Chưa có trạng thái',
                                    color: '#64748b',
                                    bgColor: '#f1f5f9'
                                };

                                const isSelected =
                                    selectedBooking?.id === booking.id;

                                return (
                                    <button
                                        key={booking.id}
                                        type="button"
                                        className={`b-item-card ${isSelected ? 'selected' : ''}`}
                                        onClick={() => {
                                            setSelectedBookingId(booking.id);
                                            setActionFeedback('');
                                        }}
                                    >
                                        <div className="card-top-line">
                                            <span className="card-code">
                                                #{booking.id}
                                            </span>
                                            <span
                                                className="card-status-badge"
                                                style={{
                                                    color: config.color,
                                                    backgroundColor: config.bgColor
                                                }}
                                            >
                                                <FontAwesomeIcon icon={faCircleDot} />
                                                {' '}{config.label}
                                            </span>
                                        </div>

                                        <h4 className="card-p-name">
                                            {booking.providerName || 'Chưa có thông tin đối tác'}
                                        </h4>

                                        <div className="card-info-row">
                                            <span>
                                                <FontAwesomeIcon icon={faCalendarDays} />
                                                {' '}{booking.schedule.date || 'Chưa có ngày'}
                                                {booking.schedule.startTime
                                                    ? ` (${booking.schedule.startTime})`
                                                    : ''}
                                            </span>
                                            <strong className="card-price">
                                                {formatPrice(booking.pricing.totalAmount)}
                                            </strong>
                                        </div>

                                        <div className="card-tags-row">
                                            {booking.items.map((item, index) => (
                                                <span
                                                    key={`${item.serviceName}-${index}`}
                                                    className="card-tag"
                                                >
                                                    {item.serviceName || 'Dịch vụ'}
                                                </span>
                                            ))}
                                        </div>
                                    </button>
                                );
                            })
                        )}
                    </div>

                    {selectedBooking && statusObj ? (
                        <div className="view-detail-pane">
                            <div className="detail-status-banner">
                                <div className="banner-top">
                                    <div>
                                        <div className="banner-code-line">
                                            Đơn dịch vụ:{' '}
                                            <strong>#{selectedBooking.id}</strong>
                                            {selectedBooking.createdAt && (
                                                <span className="sub-time">
                                                    Tạo lúc: {selectedBooking.createdAt}
                                                </span>
                                            )}
                                        </div>

                                        <h3
                                            style={{
                                                color: statusObj.color,
                                                margin: '8px 0 4px'
                                            }}
                                        >
                                            {statusObj.label}
                                        </h3>

                                        <p className="banner-desc">
                                            {statusObj.desc}
                                        </p>
                                    </div>

                                    {selectedBooking.status === 'PENDING_COMPLETION'
                                        && (selectedBooking.paymentMethod !== 'CASH'
                                            || selectedCashPaymentStatus === 'PENDING') && (
                                        <div className="customer-action-container">
                                            <button
                                                type="button"
                                                className="btn-action-accept"
                                                onClick={handleCustomerAcceptCompletion}
                                                disabled={actionLoading}
                                            >
                                                <FontAwesomeIcon icon={faCheck} />
                                                {' '}{actionLoading ? 'Đang xử lý...' : selectedBooking.paymentMethod === 'CASH' ? 'Nghiệm thu dịch vụ' : 'Nghiệm thu & Xác nhận hoàn thành'}
                                            </button>
                                        </div>
                                    )}

                                    {selectedBooking.status === 'PENDING_COMPLETION'
                                        && selectedBooking.paymentMethod === 'CASH'
                                        && selectedCashPaymentStatus === 'CUSTOMER_ACCEPTED' && (
                                        <div className="customer-action-container">
                                            <button
                                                type="button"
                                                className="btn-action-accept"
                                                onClick={handleCustomerConfirmCashPayment}
                                                disabled={actionLoading}
                                            >
                                                <FontAwesomeIcon icon={faCheck} />
                                                {' '}{actionLoading ? 'Đang xử lý...' : 'Xác nhận đã thanh toán tiền mặt'}
                                            </button>
                                            <small>Sau đó nhân viên sẽ xác nhận đã nhận tiền để hoàn tất đơn.</small>
                                        </div>
                                    )}

                                    {selectedBooking.status === 'PENDING_COMPLETION'
                                        && selectedBooking.paymentMethod === 'CASH'
                                        && selectedCashPaymentStatus === 'CUSTOMER_CONFIRMED' && (
                                        <div className="customer-action-container">
                                            <small>Đã ghi nhận bạn xác nhận thanh toán. Đơn sẽ hoàn tất khi nhân viên xác nhận đã nhận tiền.</small>
                                        </div>
                                    )}

                                    {selectedBooking.status === 'COMPLETED'
                                        && selectedBooking.paymentMethod === 'CASH' && (
                                        <div className="customer-action-container">
                                            <button type="button" className="btn-action-accept" onClick={() => openReviewModalForBooking(selectedBooking)}>
                                                Đánh giá dịch vụ
                                            </button>
                                        </div>
                                    )}

                                    {selectedBooking.status === 'PENDING_PAYMENT'
                                        && selectedBooking.paymentStatus !== 'PAID'
                                        && selectedBooking.dbId && (
                                        <div className="customer-action-container customer-payment-action">
                                            <button
                                                type="button"
                                                className="btn-action-pay"
                                                onClick={handlePayPendingBooking}
                                                disabled={paymentLoading}
                                            >
                                                <FontAwesomeIcon icon={faCreditCard} />
                                                {' '}{paymentLoading ? 'Đang chuyển đến thanh toán...' : 'Thanh toán chuyển khoản'}
                                            </button>
                                            <small>Thanh toán trực tuyến qua VNPay cho đơn hàng này.</small>
                                        </div>
                                    )}

                                    {[
                                        'PENDING_PAYMENT',
                                        'PENDING_PROVIDER',
                                        'CONFIRMED',
                                        'ASSIGNED'
                                    ].includes(selectedBooking.status) && selectedBooking.dbId && !selectedRefund && (
                                        <div className="customer-action-container">
                                            <button
                                                type="button"
                                                className="btn-action-cancel"
                                                onClick={handleCustomerCancel}
                                                disabled={actionLoading}
                                            >
                                                {actionLoading ? 'Đang xử lý...' : 'Hủy đơn'}
                                            </button>
                                            <small>
                                                Việc hủy đơn sẽ được backend kiểm tra theo trạng thái hiện tại.
                                            </small>
                                        </div>
                                    )}

                                    {selectedBooking.status === 'PENDING_PROVIDER' && selectedBooking.dbId && (
                                        <section className="customer-action-container reschedule-panel">
                                            <div className="reschedule-heading">
                                                <span className="reschedule-icon"><FontAwesomeIcon icon={faCalendarDays} /></span>
                                                <div><strong>Đổi lịch hẹn</strong><small>Chọn ngày và giờ còn đủ nhân viên</small></div>
                                            </div>
                                            <div className="reschedule-calendar">
                                                <div className="reschedule-calendar-heading">
                                                    <button type="button" aria-label="Tháng trước" disabled={rescheduleMonth.getFullYear() === new Date().getFullYear() && rescheduleMonth.getMonth() <= new Date().getMonth()} onClick={() => setRescheduleMonth(current => new Date(current.getFullYear(), current.getMonth() - 1, 1))}>‹</button>
                                                    <strong>{rescheduleMonth.toLocaleDateString('vi-VN', { month: 'long', year: 'numeric' })}</strong>
                                                    <button type="button" aria-label="Tháng sau" onClick={() => setRescheduleMonth(current => new Date(current.getFullYear(), current.getMonth() + 1, 1))}>›</button>
                                                </div>
                                                <div className="reschedule-calendar-grid reschedule-weekdays" aria-hidden="true">
                                                    {['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'].map(day => <span key={day}>{day}</span>)}
                                                </div>
                                                <div className="reschedule-calendar-grid">
                                                    {rescheduleCalendarDays.map(date => {
                                                        const key = toDateKey(date);
                                                        const inMonth = date.getMonth() === rescheduleMonth.getMonth();
                                                        const past = key < toDateKey(new Date());
                                                        const available = rescheduleCalendar[key] === true;
                                                        return <button key={key} type="button" className={`${inMonth ? '' : 'outside-month'} ${key === rescheduleDate ? 'selected' : ''} ${!available && !past && inMonth ? 'unavailable' : ''}`} disabled={!inMonth || past || !available || rescheduleAvailabilityLoading} onClick={() => { setRescheduleDate(key); setRescheduleTime(''); }}>{date.getDate()}</button>;
                                                    })}
                                                </div>
                                                <div className="reschedule-legend"><span><i /> Còn lịch</span><span className="unavailable"><i /> Hết lịch</span></div>
                                            </div>
                                            <div className="reschedule-time-area">
                                                <span className="reschedule-time-title">Giờ bắt đầu</span>
                                                <div className="reschedule-time-grid">
                                                    {rescheduleAvailabilityLoading ? <small>Đang kiểm tra lịch...</small> : rescheduleSlots.length ? rescheduleSlots.map(slot => <button key={slot.time} type="button" className={`${slot.available ? '' : 'unavailable'} ${rescheduleTime === slot.time ? 'selected' : ''}`} disabled={!slot.available || rescheduleLoading} title={slot.message} onClick={() => setRescheduleTime(slot.time)}><FontAwesomeIcon icon={faClock} /> {slot.time}</button>) : <small>Chọn ngày còn lịch để xem khung giờ.</small>}
                                                </div>
                                            </div>
                                            <button type="button" className="btn-action-accept reschedule-submit" onClick={handleReschedule} disabled={rescheduleLoading || !rescheduleDate || !rescheduleTime || (rescheduleDate === selectedBooking.scheduledStartIso?.slice(0, 10) && rescheduleTime === selectedBooking.scheduledStartIso?.slice(11, 16))}>
                                                {rescheduleLoading ? 'Đang cập nhật...' : 'Cập nhật lịch hẹn'}
                                            </button>
                                            <small className="reschedule-note">Lịch của đơn hàng này được tính là có thể giữ chỗ khi kiểm tra giờ mới.</small>
                                        </section>
                                    )}

                                    {selectedBooking.status === 'COMPLETED' && (
                                        <div className="completed-pill">
                                            <FontAwesomeIcon icon={faCheckCircle} />
                                            {' '}Đã hoàn thành
                                        </div>
                                    )}

                                    {[
                                        'CANCELLED',
                                        'REJECTED',
                                        'EXPIRED'
                                    ].includes(selectedBooking.status) && selectedBooking.paymentStatus === 'PAID' && selectedBooking.dbId && !selectedRefund && (
                                        <div className="customer-action-container">
                                            <button
                                                type="button"
                                                className="btn-action-accept"
                                                onClick={() => {
                                                    setRefundReason('');
                                                    setShowRefundModal(true);
                                                    setActionFeedback('');
                                                }}
                                            >
                                                <FontAwesomeIcon icon={faCreditCard} />
                                                {' '}Yêu cầu hoàn tiền
                                            </button>
                                            <small>
                                                Yêu cầu sẽ được hệ thống xét duyệt.
                                            </small>
                                        </div>
                                    )}
                                    {selectedRefund && (
                                        <div className="customer-action-container">
                                            <strong>Yêu cầu hoàn tiền: {selectedRefund.status}</strong>
                                            <small>
                                                {selectedRefund.refundTransferStatus === 'TRANSFERRED'
                                                    ? `Đã chuyển ${Number(selectedRefund.approvedAmount || 0).toLocaleString('vi-VN')} ₫ · ${selectedRefund.transferReference || ''}`
                                                    : selectedRefund.status === 'APPROVED'
                                                        ? 'Yêu cầu đã duyệt, đang chờ chuyển tiền.'
                                                        : selectedRefund.status === 'REJECTED'
                                                            ? `Yêu cầu bị từ chối: ${selectedRefund.decisionNote || ''}`
                                                            : 'Yêu cầu đang chờ xem xét.'}
                                            </small>
                                            {selectedRefund.transferEvidenceUrl && (
                                                <a href={selectedRefund.transferEvidenceUrl} target="_blank" rel="noreferrer">Xem chứng từ chuyển khoản</a>
                                            )}
                                        </div>
                                    )}
                                </div>

                                {statusObj.stepIndex >= 0 && (
                                    <div className="state-timeline-horizontal">
                                        {TIMELINE_STEPS.map((step, index) => {
                                            const isDone = index < statusObj.stepIndex;
                                            const isCurrent = index === statusObj.stepIndex;

                                            return (
                                                <div
                                                    key={step.title}
                                                    className={`st-node ${isDone ? 'done' : ''} ${isCurrent ? 'current' : ''}`}
                                                >
                                                    <div className="st-circle">
                                                        <FontAwesomeIcon
                                                            icon={isDone ? faCheck : step.icon}
                                                        />
                                                    </div>
                                                    <span className="st-label">
                                                        {step.title}
                                                    </span>
                                                </div>
                                            );
                                        })}
                                    </div>
                                )}
                            </div>

                            <div className="cards-two-cols">
                                <div className="panel-card">
                                    <h4>
                                        <FontAwesomeIcon icon={faBuilding} />
                                        {' '}Đơn vị cung cấp
                                    </h4>

                                    <strong>
                                        {selectedBooking.providerName || 'Chưa có thông tin đối tác'}
                                    </strong>

                                    {selectedBooking.providerPhone && (
                                        <p>
                                            <FontAwesomeIcon icon={faPhone} />
                                            {' '}Hotline: {selectedBooking.providerPhone}
                                        </p>
                                    )}

                                    {selectedBooking.providerId != null && (
                                        <span className="verified-badge">
                                            <FontAwesomeIcon icon={faShieldHalved} />
                                            {' '}Mã đối tác: {selectedBooking.providerId}
                                        </span>
                                    )}
                                </div>

                                <div className="panel-card">
                                    <h4>
                                        <FontAwesomeIcon icon={faUserCheck} />
                                        {' '}Nhân viên làm sạch
                                    </h4>

                                    {selectedBooking.cleaner ? (
                                        <div className="cleaner-flex">
                                            {selectedBooking.cleaner.avatar && (
                                                <img
                                                    src={selectedBooking.cleaner.avatar}
                                                    alt={selectedBooking.cleaner.name}
                                                    className="c-avatar"
                                                />
                                            )}

                                            <div className="c-info">
                                                <strong>{selectedBooking.cleaner.name}</strong>

                                                {selectedBooking.cleaner.phone && (
                                                    <span className="c-phone">
                                                        <FontAwesomeIcon icon={faPhone} />
                                                        {' '}{selectedBooking.cleaner.phone}
                                                    </span>
                                                )}

                                                {(selectedBooking.cleaner.rating != null ||
                                                    selectedBooking.cleaner.completedJobs != null) && (
                                                    <div className="c-stats">
                                                        {selectedBooking.cleaner.rating != null && (
                                                            <span className="star-tag">
                                                                <FontAwesomeIcon icon={faStar} />
                                                                {' '}{selectedBooking.cleaner.rating}
                                                            </span>
                                                        )}

                                                        {selectedBooking.cleaner.completedJobs != null && (
                                                            <span>
                                                                {selectedBooking.cleaner.completedJobs} đơn thành công
                                                            </span>
                                                        )}
                                                    </div>
                                                )}
                                            </div>
                                        </div>
                                    ) : (
                                        <p style={{ color: '#64748b', fontStyle: 'italic', fontSize: 13 }}>Đang chờ đối tác chỉ định nhân viên thực hiện.</p>
                                    )}
                                </div>
                            </div>

                            <div className="panel-card">
                                <h4>
                                    <FontAwesomeIcon icon={faLocationDot} />
                                    {' '}Địa điểm & Lịch hẹn
                                </h4>

                                <div className="addr-time-grid">
                                    <div>
                                        <span className="label-dim">Địa chỉ thực hiện:</span>
                                        <p className="addr-text">
                                            {selectedBooking.address.formattedAddress || 'Chưa có dữ liệu địa chỉ'}
                                        </p>

                                        {selectedBooking.address.lat != null &&
                                            selectedBooking.address.lng != null && (
                                                <span className="gps-pill">
                                                    GPS: Lat {selectedBooking.address.lat},
                                                    {' '}Lng {selectedBooking.address.lng}
                                                </span>
                                            )}
                                    </div>

                                    <div>
                                        <span className="label-dim">Khung giờ hẹn:</span>
                                        <strong className="time-val">
                                            {selectedBooking.schedule.startTime || '--:--'}
                                            {' - '}
                                            {selectedBooking.schedule.endTime || '--:--'}
                                        </strong>

                                        <span className="date-val">
                                            <FontAwesomeIcon icon={faCalendarDays} />
                                            {' '}Ngày: {selectedBooking.schedule.date || 'Chưa có dữ liệu'}
                                            {selectedBooking.schedule.durationHours != null
                                                ? ` (${selectedBooking.schedule.durationHours} tiếng)`
                                                : ''}
                                        </span>
                                    </div>
                                </div>
                            </div>

                            <div className="panel-card">
                                <h4>
                                    <FontAwesomeIcon icon={faFileInvoice} />
                                    {' '}Chi tiết dịch vụ
                                </h4>

                                {selectedBooking.items.length === 0 ? (
                                    <p>Backend chưa trả chi tiết dịch vụ cho đơn này.</p>
                                ) : (
                                    <div className="items-snapshot-list">
                                        {selectedBooking.items.map((item, index) => (
                                            <div
                                                key={`${item.serviceName}-${index}`}
                                                className="snapshot-row"
                                            >
                                                <div>
                                                    <strong>
                                                        {item.serviceName || 'Dịch vụ'}
                                                    </strong>

                                                    {item.packageName && (
                                                        <span className="pkg-name">
                                                            Gói: {item.packageName}
                                                        </span>
                                                    )}

                                                    {item.quantity != null && (
                                                        <span className="pkg-name">
                                                            Số lượng: {item.quantity}
                                                        </span>
                                                    )}

                                                    {item.notes && (
                                                        <p className="pkg-note">
                                                            Ghi chú: {item.notes}
                                                        </p>
                                                    )}
                                                </div>

                                                <strong className="row-price">
                                                    {formatPrice(item.estimatedPrice)}
                                                </strong>
                                            </div>
                                        ))}

                                        <div className="total-calc-box">
                                            <div className="calc-row">
                                                <span>Tạm tính:</span>
                                                <span>
                                                    {formatPrice(selectedBooking.pricing.subtotal)}
                                                </span>
                                            </div>

                                            {Number(selectedBooking.pricing.discount) > 0 && (
                                                <div className="calc-row discount">
                                                    <span>Giảm giá:</span>
                                                    <span>
                                                        -{formatPrice(selectedBooking.pricing.discount)}
                                                    </span>
                                                </div>
                                            )}

                                            {Number(selectedBooking.pricing.pointsDiscount) > 0 && (
                                                <div className="calc-row discount">
                                                    <span>Giảm bằng Ccoin:</span>
                                                    <span>
                                                        -{formatPrice(selectedBooking.pricing.pointsDiscount)}
                                                    </span>
                                                </div>
                                            )}

                                            {Number(selectedBooking.pricing.platformFee) > 0 && (
                                                <div className="calc-row">
                                                    <span>Phí nền tảng:</span>
                                                    <span>
                                                        +{formatPrice(selectedBooking.pricing.platformFee)}
                                                    </span>
                                                </div>
                                            )}

                                            <div className="calc-row final">
                                                <span>
                                                    Tổng tiền
                                                    {selectedBooking.paymentMethod
                                                        ? ` (${selectedBooking.paymentMethod})`
                                                        : ''}
                                                </span>
                                                <strong className="price-big">
                                                    {formatPrice(selectedBooking.pricing.totalAmount)}
                                                </strong>
                                            </div>

                                            <div className="calc-row">
                                                <span>Trạng thái thanh toán:</span>
                                                <strong>
                                                    {{
                                                        PAID: 'Đã thanh toán',
                                                        REVIEW: 'Cần đối soát',
                                                        PENDING: 'Đang xử lý',
                                                        FAILED: 'Thất bại',
                                                        UNPAID: 'Chưa thanh toán'
                                                    }[selectedBooking.paymentStatus] || selectedBooking.paymentStatus || 'Chưa có dữ liệu'}
                                                </strong>
                                            </div>

                                            {selectedBooking.paymentRecords.length > 0 && (
                                                <div className="booking-records">
                                                    <strong>Lịch sử thanh toán</strong>
                                                    {selectedBooking.paymentRecords.map(payment => (
                                                        <div className="calc-row" key={payment.id}>
                                                            <span>
                                                                {payment.method || payment.provider || 'Thanh toán'}
                                                                {' · '}{payment.status || 'Chưa xác định'}
                                                            </span>
                                                            <span>{formatPrice(payment.amount)}</span>
                                                        </div>
                                                    ))}
                                                </div>
                                            )}

                                            {selectedBooking.refundRecords.length > 0 && (
                                                <div className="booking-records">
                                                    <strong>Lịch sử hoàn tiền</strong>
                                                    {selectedBooking.refundRecords.map(refund => (
                                                        <div className="calc-row" key={refund.id}>
                                                            <span>{refund.status || 'Đang xử lý'}</span>
                                                            <span>
                                                                {formatPrice(refund.approvedAmount ?? refund.requestedAmount)}
                                                            </span>
                                                        </div>
                                                    ))}
                                                </div>
                                            )}
                                        </div>
                                    </div>
                                )}
                            </div>

                            <div className="panel-card">
                                <h4>
                                    <FontAwesomeIcon icon={faClock} />
                                    {' '}Lịch sử trạng thái
                                </h4>

                                {selectedBooking.history.length === 0 ? (
                                    <p>Backend chưa trả lịch sử trạng thái cho đơn này.</p>
                                ) : (
                                    <div className="history-flow">
                                        {selectedBooking.history.map((history, index) => (
                                            <div
                                                key={`${history.time}-${index}`}
                                                className="history-flow-item"
                                            >
                                                <div className="flow-dot" />
                                                <div className="flow-body">
                                                    <div className="flow-meta">
                                                        <span className="flow-actor">
                                                            {history.actor || 'Chưa có thông tin người cập nhật'}
                                                        </span>
                                                        <span className="flow-time">
                                                            {history.time}
                                                        </span>
                                                    </div>
                                                    <p className="flow-desc">
                                                        {history.text || 'Trạng thái đã được cập nhật.'}
                                                    </p>
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </div>

                            <div className="panel-card customer-work-logs-panel">
                                <h4>
                                    <FontAwesomeIcon icon={faBroom} />
                                    {' '}Cập nhật từ nhân viên
                                </h4>
                                {cleanerWorkLogsLoading ? (
                                    <p className="customer-work-logs-muted">Đang tải cập nhật công việc...</p>
                                ) : cleanerWorkLogsError ? (
                                    <p className="customer-work-logs-error">{cleanerWorkLogsError}</p>
                                ) : cleanerWorkLogs.length === 0 ? (
                                    <p className="customer-work-logs-muted">Nhân viên chưa gửi cập nhật hoặc ảnh cho đơn hàng này.</p>
                                ) : (
                                    <div className="customer-work-logs-list">
                                        {cleanerWorkLogs.map(log => {
                                            const logType = String(log.logType || log.type || '').toUpperCase();
                                            const images = Array.isArray(log.imageUrls) ? log.imageUrls : [];
                                            return (
                                                <article className={`customer-work-log ${logType === 'INCIDENT' ? 'incident' : ''}`} key={log.id}>
                                                    <div className="customer-work-log-heading">
                                                        <strong>
                                                            {logType === 'INCIDENT'
                                                                ? 'Báo cáo sự cố'
                                                                : logType === 'FINAL_REPORT'
                                                                    ? 'Báo cáo hoàn thành'
                                                                    : 'Cập nhật tiến độ'}
                                                        </strong>
                                                        <time>{formatDate(log.createdAt)}</time>
                                                    </div>
                                                    {log.cleanerName && <span className="customer-work-log-author">Nhân viên: {log.cleanerName}</span>}
                                                    {logType === 'INCIDENT' && (log.category || log.severity) && (
                                                        <p className="customer-work-log-meta">
                                                            {log.category || 'Sự cố'}{log.severity ? ` · Mức độ ${log.severity}` : ''}
                                                        </p>
                                                    )}
                                                    <p className="customer-work-log-note">{log.note}</p>
                                                    {images.length > 0 && (
                                                        <div className="customer-work-log-images">
                                                            {images.map((url, index) => (
                                                                <a href={url} target="_blank" rel="noreferrer" key={`${log.id}-${index}`}>
                                                                    <img src={url} alt={`Ảnh cập nhật công việc ${index + 1}`} loading="lazy" />
                                                                </a>
                                                            ))}
                                                        </div>
                                                    )}
                                                </article>
                                            );
                                        })}
                                    </div>
                                )}
                            </div>
                        </div>
                    ) : (
                        <div className="view-detail-pane">
                            <p>Chọn một đơn hàng để xem chi tiết.</p>
                        </div>
                    )}
                </div>
            )}

            {showRefundModal && selectedBooking && (
                <div className="modal-overlay">
                    <div
                        className="modal-card"
                        role="dialog"
                        aria-modal="true"
                        aria-labelledby="refund-modal-title"
                    >
                        <div className="modal-top">
                            <FontAwesomeIcon
                                icon={faCreditCard}
                                className="modal-ico"
                            />
                            <h3 id="refund-modal-title">Yêu cầu hoàn tiền</h3>
                            <p>Đơn hàng #{selectedBooking.id}</p>
                        </div>

                        <div className="form-group" style={{ margin: '16px 0' }}>
                            <label htmlFor="refund-reason">
                                Lý do yêu cầu hoàn tiền
                            </label>

                            <textarea
                                id="refund-reason"
                                rows="4"
                                maxLength={1000}
                                style={{
                                    width: '100%',
                                    padding: '10px',
                                    marginTop: '8px',
                                    borderRadius: '8px',
                                    border: '1px solid #cbd5e1',
                                    boxSizing: 'border-box',
                                    resize: 'vertical'
                                }}
                                placeholder="Nhập lý do yêu cầu hoàn tiền..."
                                value={refundReason}
                                onChange={event => setRefundReason(event.target.value)}
                                disabled={refundLoading}
                            />

                            <small>{refundReason.length}/1000 ký tự</small>
                        </div>

                        <p style={{ fontSize: '13px', color: '#64748b' }}>
                            Gửi yêu cầu không đồng nghĩa tiền đã được hoàn.
                        </p>

                        <div className="modal-actions">
                            <button
                                type="button"
                                className="btn-save-review"
                                onClick={handleRequestRefund}
                                disabled={refundLoading || !refundReason.trim()}
                            >
                                {refundLoading ? 'Đang gửi...' : 'Gửi yêu cầu'}
                            </button>

                            <button
                                type="button"
                                className="btn-skip"
                                onClick={() => {
                                    if (!refundLoading) setShowRefundModal(false);
                                }}
                                disabled={refundLoading}
                            >
                                Đóng
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {showCancelModal && selectedBooking && (
                <div className="modal-overlay" onMouseDown={event => {
                    if (event.target === event.currentTarget && !actionLoading) setShowCancelModal(false);
                }}>
                    <div className="modal-card cancel-confirm-modal" role="dialog" aria-modal="true" aria-labelledby="cancel-booking-title">
                        <div className="modal-top">
                            <div className="modal-ico cancel-confirm-icon"><FontAwesomeIcon icon={faShieldHalved} /></div>
                            <h3 id="cancel-booking-title">Xác nhận hủy đơn</h3>
                            <p>Bạn có chắc muốn hủy đơn dịch vụ #{selectedBooking.id} không? Trạng thái đơn sẽ được cập nhật theo chính sách hủy.</p>
                        </div>
                        <div className="modal-actions">
                            <button type="button" className="btn-skip" disabled={actionLoading} onClick={() => setShowCancelModal(false)}>Quay lại</button>
                            <button type="button" className="btn-confirm-cancel" disabled={actionLoading} onClick={confirmCustomerCancel}>
                                {actionLoading ? 'Đang xử lý...' : 'Xác nhận hủy đơn'}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {showReviewModal && (
                <div className="modal-overlay">
                    <form className="modal-card" onSubmit={handleSubmitReview}>
                        <div className="modal-top">
                            <FontAwesomeIcon
                                icon={faCheckCircle}
                                className="modal-ico"
                            />
                            <h3>Nghiệm thu hoàn tất</h3>
                            <p>Đơn hàng đã được cập nhật trên hệ thống.</p>
                        </div>

                        {reviewableServices.length > 1 && (
                            <div className="form-group review-service-picker">
                                <label htmlFor="review-service-select">Dịch vụ muốn đánh giá</label>
                                <select
                                    id="review-service-select"
                                    value={selectedReviewServiceId}
                                    onChange={event => setSelectedReviewServiceId(event.target.value)}
                                    disabled={reviewSubmitting}
                                    required
                                >
                                    {reviewableServices.map(item => (
                                        <option key={item.serviceId} value={String(item.serviceId)}>
                                            {item.serviceName || `Dịch vụ #${item.serviceId}`}
                                        </option>
                                    ))}
                                </select>
                            </div>
                        )}
                        {reviewableServices.length === 1 && (
                            <p className="review-service-selected">
                                Dịch vụ: <strong>{reviewableServices[0].serviceName || `#${reviewableServices[0].serviceId}`}</strong>
                            </p>
                        )}

                        <div className="rating-selector">
                            <span>Mức độ hài lòng:</span>
                            <div className="stars-row">
                                {[1, 2, 3, 4, 5].map(star => (
                                    <button
                                        key={star}
                                        type="button"
                                        className={`star-ico ${star <= ratingScore ? 'active' : ''}`}
                                        onClick={() => setRatingScore(star)}
                                        aria-label={`${star} sao`}
                                        aria-pressed={ratingScore === star}
                                        disabled={reviewSubmitting}
                                    >
                                        <FontAwesomeIcon icon={faStar} />
                                    </button>
                                ))}
                            </div>
                        </div>

                        <div className="form-group review-comment-group">
                            <label htmlFor="rating-comment">
                                Nhận xét chất lượng dịch vụ
                            </label>
                            <textarea
                                id="rating-comment"
                                rows="3"
                                placeholder="Nhập nhận xét của bạn..."
                                value={ratingComment}
                                onChange={event => setRatingComment(event.target.value)}
                                maxLength={2000}
                                required
                                disabled={reviewSubmitting}
                            />
                            <span className="review-comment-count">{ratingComment.length}/2000 ký tự</span>
                        </div>

                        {reviewError && (
                            <p className="review-modal-feedback is-error" role="alert">{reviewError}</p>
                        )}

                        <div className="modal-actions">
                            <button
                                type="submit"
                                className="btn-save-review"
                                disabled={reviewSubmitting || !selectedReviewServiceId || !ratingComment.trim()}
                            >
                                {reviewSubmitting ? 'Đang gửi...' : 'Gửi đánh giá dịch vụ'}
                            </button>

                            <button
                                type="button"
                                className="btn-skip"
                                onClick={() => setShowReviewModal(false)}
                                disabled={reviewSubmitting}
                            >
                                Đóng
                            </button>
                        </div>
                    </form>
                </div>
            )}
        </div>
    );
}
