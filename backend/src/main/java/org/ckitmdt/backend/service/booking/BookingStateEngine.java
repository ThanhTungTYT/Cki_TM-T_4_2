
package org.ckitmdt.backend.service.booking;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.ckitmdt.backend.dto.booking.*;
import org.ckitmdt.backend.entity.Booking;
import org.ckitmdt.backend.entity.BookingAssignment;
import org.ckitmdt.backend.entity.BookingStatusHistory;
import org.ckitmdt.backend.entity.CancellationRefund;
import org.ckitmdt.backend.entity.Employee;
import org.ckitmdt.backend.entity.Partner;
import org.ckitmdt.backend.repository.EmployeeRepository;
import org.ckitmdt.backend.repository.PartnerRepository;
import org.ckitmdt.backend.entity.User;
import org.ckitmdt.backend.repository.BookingAssignmentRepository;
import org.ckitmdt.backend.repository.BookingItemRepository;
import org.ckitmdt.backend.repository.BookingRepository;
import org.ckitmdt.backend.repository.BookingStatusHistoryRepository;
import org.ckitmdt.backend.repository.CancellationRefundRepository;
import org.ckitmdt.backend.repository.UserRepository;
import org.ckitmdt.backend.repository.PaymentRepository;
import org.ckitmdt.backend.entity.Payment;
import org.ckitmdt.backend.entity.AdminNotification;
import org.ckitmdt.backend.repository.AdminNotificationRepository;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.stream.Collectors;

@Slf4j
@Service
@RequiredArgsConstructor
public class BookingStateEngine {

    private final BookingRepository bookingRepository;
    private final BookingAssignmentRepository bookingAssignmentRepository;
    private final BookingStatusHistoryRepository bookingStatusHistoryRepository;
    private final CancellationRefundRepository cancellationRefundRepository;
    private final BookingItemRepository bookingItemRepository;
    private final UserRepository userRepository;
    private final PaymentRepository paymentRepository;
    private final org.ckitmdt.backend.service.BookingRewardLifecycleService rewardLifecycleService;
    private final org.ckitmdt.backend.service.CustomerNotificationService customerNotificationService;
    private final EmployeeRepository employeeRepository;
    private final PartnerRepository partnerRepository;
    private final AdminNotificationRepository adminNotificationRepository;

    @Transactional
    public BookingResponse executeAction(
            Long bookingId,
            BookingActionRequest request,
            String userEmail) {

        Booking booking = bookingRepository.findByIdForUpdate(bookingId)
                .orElseThrow(() -> new ResponseStatusException(
                        HttpStatus.NOT_FOUND,
                        "Không tìm thấy đơn hàng với ID: " + bookingId
                ));

        User currentUser = null;

        if (userEmail != null && !userEmail.isBlank()) {
            currentUser = userRepository.findByEmail(userEmail).orElse(null);
        }

        if (request == null) {
            throw new ResponseStatusException(
                    HttpStatus.BAD_REQUEST,
                    "Dữ liệu yêu cầu không hợp lệ."
            );
        }

        if (request.getVersion() != null
                && !request.getVersion().equals(booking.getVersion())) {
            throw new ResponseStatusException(
                    HttpStatus.CONFLICT,
                    "Đơn hàng đã được cập nhật bởi thao tác khác. Vui lòng tải lại dữ liệu mới nhất."
            );
        }

        if (request.getAction() == null || request.getAction().isBlank()) {
            throw new ResponseStatusException(
                    HttpStatus.BAD_REQUEST,
                    "Hành động không được để trống."
            );
        }

        BookingActionEnum action;

        try {
            action = BookingActionEnum.valueOf(
                    request.getAction().trim().toUpperCase(Locale.ROOT)
            );
        } catch (IllegalArgumentException e) {
            throw new ResponseStatusException(
                    HttpStatus.BAD_REQUEST,
                    "Hành động không hợp lệ: " + request.getAction()
            );
        }

        BookingStatusEnum currentStatus;

        try {
            currentStatus = BookingStatusEnum.valueOf(booking.getStatus());
        } catch (Exception e) {
            throw new ResponseStatusException(
                    HttpStatus.BAD_REQUEST,
                    "Trạng thái đơn hàng không hợp lệ: " + booking.getStatus()
            );
        }

        validateActorPermission(booking, currentUser, action);

        if (action == BookingActionEnum.CANCEL && currentUser != null) {
            String uRole = normalizeRole(currentUser.getRole());
            boolean isPartnerActor = booking.getPartner() != null && booking.getPartner().getUser() != null && booking.getPartner().getUser().getId().equals(currentUser.getId());
            if ((isAdminRole(uRole) || isPartnerActor) && (request.getNote() == null || request.getNote().isBlank())) {
                throw new ResponseStatusException(
                        HttpStatus.BAD_REQUEST,
                        (isPartnerActor ? "Nhà cung cấp" : "Admin") + " phải ghi rõ lý do khi hủy đơn hàng."
                );
            }
        }

        Payment cashPayment = paymentRepository.findByBooking_Id(bookingId).stream()
                .filter(payment -> "CASH".equalsIgnoreCase(payment.getPaymentProvider()))
                .findFirst()
                .orElse(null);

        if (action == BookingActionEnum.CUSTOMER_ACCEPT && cashPayment != null
                && !"PENDING".equalsIgnoreCase(cashPayment.getStatus())) {
            throw new ResponseStatusException(HttpStatus.CONFLICT,
                    "Đơn tiền mặt này đã được khách hàng nghiệm thu trước đó.");
        }

        if (action == BookingActionEnum.CUSTOMER_CONFIRM_CASH_PAYMENT) {
            if (currentStatus != BookingStatusEnum.PENDING_COMPLETION
                    || cashPayment == null
                    || !"CUSTOMER_ACCEPTED".equalsIgnoreCase(cashPayment.getStatus())) {
                throw new ResponseStatusException(
                        HttpStatus.CONFLICT,
                        "Khách hàng cần nghiệm thu đơn hàng trước khi xác nhận đã thanh toán tiền mặt."
                );
            }
        }

        if (action == BookingActionEnum.PROVIDER_CONFIRM_CASH_PAYMENT) {
            if (currentStatus != BookingStatusEnum.PENDING_COMPLETION
                    || cashPayment == null
                    || !"CUSTOMER_CONFIRMED".equalsIgnoreCase(cashPayment.getStatus())) {
                throw new ResponseStatusException(
                        HttpStatus.CONFLICT,
                        "Chỉ được xác nhận đã thu tiền sau khi khách hàng nghiệm thu và xác nhận thanh toán."
                );
            }
        }

        if (currentStatus == BookingStatusEnum.PENDING_PAYMENT
                && booking.getHoldExpiresAt() != null
                && LocalDateTime.now().isAfter(booking.getHoldExpiresAt())
                && action != BookingActionEnum.CUSTOMER_PAY_SUCCESS) {

            String oldStatus = booking.getStatus();

            booking.setStatus(BookingStatusEnum.EXPIRED.name());
            booking.setUpdatedAt(LocalDateTime.now());

            Booking expiredBooking = bookingRepository.save(booking);

            bookingStatusHistoryRepository.save(BookingStatusHistory.builder()
                    .booking(expiredBooking)
                    .oldStatus(oldStatus)
                    .newStatus(BookingStatusEnum.EXPIRED.name())
                    .changedBy(currentUser)
                    .note("Hết hạn giữ chỗ")
                    .createdAt(LocalDateTime.now())
                    .build());

            customerNotificationService.notifyBookingStatus(expiredBooking);
            rewardLifecycleService.processBooking(expiredBooking.getId());

            return mapToBookingResponse(expiredBooking);
        }

        if (action == BookingActionEnum.PROVIDER_ACCEPT
                && currentStatus == BookingStatusEnum.PENDING_PROVIDER) {
            LocalDateTime checkNow = LocalDateTime.now();
            LocalDateTime deadline = booking.getProviderDeadlineAt();
            if (deadline == null && booking.getScheduledStart() != null && booking.getCreatedAt() != null) {
                deadline = BookingService.calculateProviderDeadline(booking.getScheduledStart(), booking.getCreatedAt());
            }
            if ((deadline != null && !checkNow.isBefore(deadline))
                    || (booking.getScheduledStart() != null && !checkNow.isBefore(booking.getScheduledStart()))) {
                throw new ResponseStatusException(
                        HttpStatus.CONFLICT,
                        "Đơn hàng đã quá thời hạn tiếp nhận hoặc đã qua giờ hẹn nên không thể xác nhận."
                );
            }
        }

        BookingStatusEnum targetStatus = determineNextStatus(
                currentStatus,
                action
        );

        if (action == BookingActionEnum.CUSTOMER_ACCEPT && cashPayment != null) {
            targetStatus = currentStatus;
        }

        LocalDateTime now = LocalDateTime.now();


        // Kiểm tra xem tất cả cleaner hoạt động đã nộp kết quả hoàn thành chưa
        if (action == BookingActionEnum.SUBMIT_COMPLETION) {
            List<BookingAssignment> activeAssignments = bookingAssignmentRepository.findByBooking_IdOrderByIdAsc(booking.getId())
                    .stream()
                    .filter(a -> !"DECLINED".equalsIgnoreCase(a.getStatus()) && !"CANCELLED".equalsIgnoreCase(a.getStatus()))
                    .toList();
            boolean allSubmitted = !activeAssignments.isEmpty() && activeAssignments.stream()
                    .allMatch(a -> "WORK_SUBMITTED".equalsIgnoreCase(a.getStatus()) || "COMPLETED".equalsIgnoreCase(a.getStatus()));
            if (!allSubmitted) {
                targetStatus = BookingStatusEnum.IN_PROGRESS;
            }
        }

        String oldStatus = booking.getStatus();

        if (cashPayment != null) {
            if (action == BookingActionEnum.CUSTOMER_ACCEPT) {
                cashPayment.setStatus("CUSTOMER_ACCEPTED");
                paymentRepository.save(cashPayment);
            } else if (action == BookingActionEnum.CUSTOMER_CONFIRM_CASH_PAYMENT) {
                cashPayment.setStatus("CUSTOMER_CONFIRMED");
                paymentRepository.save(cashPayment);
                notifyCleanerCashPaymentConfirmed(booking, now);
            } else if (action == BookingActionEnum.PROVIDER_CONFIRM_CASH_PAYMENT) {
                cashPayment.setStatus("SUCCESS");
                cashPayment.setPaidAt(now);
                cashPayment.setTransactionCode("CASH-" + booking.getBookingCode());
                paymentRepository.save(cashPayment);
            }
        }

        booking.setStatus(targetStatus.name());
        if (targetStatus == BookingStatusEnum.PENDING_PROVIDER) {
            booking.setProviderDeadlineAt(BookingService.calculateProviderDeadline(booking.getScheduledStart(), now));
        }
        booking.setUpdatedAt(now);

        if (targetStatus == BookingStatusEnum.COMPLETED) {
            booking.setCompletedAt(now);
            List<BookingAssignment> assignments = bookingAssignmentRepository.findByBooking_IdOrderByIdAsc(booking.getId());
            for (BookingAssignment a : assignments) {
                if (!"CANCELLED".equalsIgnoreCase(a.getStatus()) && !"DECLINED".equalsIgnoreCase(a.getStatus())) {
                    a.setStatus("COMPLETED");
                    if (a.getCompletedAt() == null) a.setCompletedAt(now);
                    bookingAssignmentRepository.save(a);

                    Employee emp = a.getEmployee();
                    if (emp != null) {
                        emp.setTotalCompletedJobs((emp.getTotalCompletedJobs() != null ? emp.getTotalCompletedJobs() : 0) + 1);
                        employeeRepository.save(emp);
                        if (emp.getUser() != null) {
                            adminNotificationRepository.save(AdminNotification.builder()
                                    .recipient(emp.getUser())
                                    .type("BOOKING_COMPLETED")
                                    .title("Khách hàng đã nghiệm thu đơn #" + booking.getBookingCode())
                                    .message("Đơn hàng #" + booking.getBookingCode() + " đã hoàn thành. Cảm ơn bạn đã hoàn thành tốt công việc!")
                                    .referenceType("BOOKING_ASSIGNMENT")
                                    .referenceId(a.getId())
                                    .createdAt(now)
                                    .build());
                        }
                    }
                }
            }
            if (booking.getPartner() != null) {
                Partner p = booking.getPartner();
                p.setTotalCompletedJobs((p.getTotalCompletedJobs() != null ? p.getTotalCompletedJobs() : 0) + 1);
                partnerRepository.save(p);
                if (p.getUser() != null) {
                    adminNotificationRepository.save(AdminNotification.builder()
                            .recipient(p.getUser())
                            .type("BOOKING_COMPLETED")
                            .title("Đơn hàng #" + booking.getBookingCode() + " đã hoàn thành")
                            .message("Khách hàng đã xác nhận nghiệm thu hoàn thành đơn hàng #" + booking.getBookingCode() + ".")
                            .referenceType("BOOKING")
                            .referenceId(booking.getId())
                            .createdAt(now)
                            .build());
                }
            }
        }

        if (targetStatus == BookingStatusEnum.CANCELLED
                || targetStatus == BookingStatusEnum.REJECTED) {
            booking.setCancelledAt(now);

            if (request.getNote() != null
                    && !request.getNote().isBlank()) {
                booking.setCancelReason(request.getNote());
            }

            List<BookingAssignment> assignments = bookingAssignmentRepository.findByBooking_IdOrderByIdAsc(booking.getId());
            for (BookingAssignment a : assignments) {
                if (!"COMPLETED".equalsIgnoreCase(a.getStatus())) {
                    boolean wasActive = !"CANCELLED".equalsIgnoreCase(a.getStatus())
                            && !"DECLINED".equalsIgnoreCase(a.getStatus());
                    a.setStatus("CANCELLED");
                    bookingAssignmentRepository.save(a);
                    if (wasActive && a.getEmployee() != null && a.getEmployee().getUser() != null) {
                        adminNotificationRepository.save(AdminNotification.builder()
                                .recipient(a.getEmployee().getUser())
                                .type("BOOKING_CANCELLED")
                                .title("Đơn hàng #" + booking.getBookingCode() + " đã bị hủy")
                                .message("Phân công cho đơn hàng #" + booking.getBookingCode() + " đã bị hủy"
                                        + (booking.getCancelReason() != null && !booking.getCancelReason().isBlank()
                                                ? ". Lý do: " + booking.getCancelReason() : "."))
                                .referenceType("BOOKING_ASSIGNMENT")
                                .referenceId(a.getId())
                                .createdAt(now)
                                .build());
                    }
                }
            }

            boolean cancelledByCustomer = currentUser != null
                    && booking.getCustomer() != null
                    && currentUser.getId().equals(booking.getCustomer().getId());
            if (cancelledByCustomer
                    && booking.getPartner() != null
                    && booking.getPartner().getUser() != null) {
                adminNotificationRepository.save(AdminNotification.builder()
                        .recipient(booking.getPartner().getUser())
                        .type("BOOKING_CANCELLED_BY_CUSTOMER")
                        .title("Khách hàng đã hủy đơn #" + booking.getBookingCode())
                        .message("Khách hàng " + booking.getCustomer().getFullName()
                                + " đã hủy đơn hàng #" + booking.getBookingCode()
                                + (booking.getCancelReason() != null && !booking.getCancelReason().isBlank()
                                        ? ". Lý do: " + booking.getCancelReason() : "."))
                        .referenceType("BOOKING")
                        .referenceId(booking.getId())
                        .createdAt(now)
                        .build());
            }
        }

        Booking savedBooking = bookingRepository.save(booking);

        bookingStatusHistoryRepository.save(BookingStatusHistory.builder()
                .booking(savedBooking)
                .oldStatus(oldStatus)
                .newStatus(targetStatus.name())
                .changedBy(currentUser)
                .note(request.getNote() != null
                        ? request.getNote()
                        : "Thực hiện hành động: " + action.name())
                .createdAt(LocalDateTime.now())
                .build());

        log.info(
                "Booking [{}] chuyển trạng thái {} -> {} qua hành động [{}], user [{}]",
                savedBooking.getBookingCode(),
                oldStatus,
                targetStatus.name(),
                action.name(),
                currentUser != null ? currentUser.getEmail() : "SYSTEM"
        );

        if (!oldStatus.equals(targetStatus.name())) {
            customerNotificationService.notifyBookingStatus(savedBooking);
        }
        rewardLifecycleService.processBooking(savedBooking.getId());
        return mapToBookingResponse(savedBooking);
    }

    /**
     * Đồng bộ hóa và tập trung logic chuyển trạng thái đơn hàng (A02).
     * Tất cả các dịch vụ (CleanerAssignmentService, ProviderBookingController, ...) đều ủy quyền chuyển trạng thái qua phương thức này.
     */
    @Transactional
    public Booking transitionBooking(
            Booking booking,
            BookingStatusEnum targetStatus,
            User currentUser,
            String note
    ) {
        String oldStatus = booking.getStatus();
        LocalDateTime now = LocalDateTime.now();

        booking.setStatus(targetStatus.name());
        booking.setUpdatedAt(now);

        if (targetStatus == BookingStatusEnum.COMPLETED) {
            booking.setCompletedAt(now);
            List<BookingAssignment> assignments = bookingAssignmentRepository.findByBooking_IdOrderByIdAsc(booking.getId());
            for (BookingAssignment a : assignments) {
                if (!"CANCELLED".equalsIgnoreCase(a.getStatus()) && !"DECLINED".equalsIgnoreCase(a.getStatus())) {
                    a.setStatus("COMPLETED");
                    if (a.getCompletedAt() == null) a.setCompletedAt(now);
                    bookingAssignmentRepository.save(a);

                    Employee emp = a.getEmployee();
                    if (emp != null) {
                        emp.setTotalCompletedJobs((emp.getTotalCompletedJobs() != null ? emp.getTotalCompletedJobs() : 0) + 1);
                        employeeRepository.save(emp);
                    }
                }
            }
            if (booking.getPartner() != null) {
                Partner p = booking.getPartner();
                p.setTotalCompletedJobs((p.getTotalCompletedJobs() != null ? p.getTotalCompletedJobs() : 0) + 1);
                partnerRepository.save(p);
            }
        }

        if (targetStatus == BookingStatusEnum.CANCELLED || targetStatus == BookingStatusEnum.REJECTED) {
            booking.setCancelledAt(now);
            if (note != null && !note.isBlank()) {
                booking.setCancelReason(note);
            }
            List<BookingAssignment> assignments = bookingAssignmentRepository.findByBooking_IdOrderByIdAsc(booking.getId());
            for (BookingAssignment a : assignments) {
                if (!"COMPLETED".equalsIgnoreCase(a.getStatus())) {
                    a.setStatus("CANCELLED");
                    bookingAssignmentRepository.save(a);
                }
            }
        }

        Booking savedBooking = bookingRepository.save(booking);

        bookingStatusHistoryRepository.save(BookingStatusHistory.builder()
                .booking(savedBooking)
                .oldStatus(oldStatus)
                .newStatus(targetStatus.name())
                .changedBy(currentUser)
                .note(note != null && !note.isBlank() ? note : "Chuyển trạng thái sang " + targetStatus.name())
                .createdAt(now)
                .build());

        log.info(
                "Booking [{}] chuyển trạng thái {} -> {} qua transitionBooking, user [{}]",
                savedBooking.getBookingCode(),
                oldStatus,
                targetStatus.name(),
                currentUser != null ? currentUser.getEmail() : "SYSTEM"
        );

        // Tránh gửi thông báo gây hiểu nhầm "Đơn đã được xác nhận" khi đơn bị lùi trạng thái từ ASSIGNED/EN_ROUTE về CONFIRMED do đổi nhân sự
        boolean isRollbackToConfirmed = targetStatus == BookingStatusEnum.CONFIRMED
                && ("ASSIGNED".equalsIgnoreCase(oldStatus) || "EN_ROUTE".equalsIgnoreCase(oldStatus));
        if (!isRollbackToConfirmed) {
            customerNotificationService.notifyBookingStatus(savedBooking);
        }
        return savedBooking;
    }

    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public void expirePendingPayment(Long bookingId) {
        Booking booking = bookingRepository.findByIdForUpdate(bookingId).orElse(null);

        if (booking == null
                || !BookingStatusEnum.PENDING_PAYMENT.name().equals(booking.getStatus())
                || booking.getHoldExpiresAt() == null
                || LocalDateTime.now().isBefore(booking.getHoldExpiresAt())) {
            return;
        }

        LocalDateTime now = LocalDateTime.now();
        String oldStatus = booking.getStatus();

        booking.setStatus(BookingStatusEnum.EXPIRED.name());
        booking.setUpdatedAt(now);

        Booking saved = bookingRepository.save(booking);

        bookingStatusHistoryRepository.save(BookingStatusHistory.builder()
                .booking(saved)
                .oldStatus(oldStatus)
                .newStatus(BookingStatusEnum.EXPIRED.name())
                .note("Hết thời gian giữ chỗ mà chưa nhận được thanh toán.")
                .createdAt(now)
                .build());

        customerNotificationService.notifyBookingStatus(saved);
        rewardLifecycleService.processBooking(saved.getId());
    }

    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public void expirePendingProvider(Long bookingId) {
        Booking booking = bookingRepository.findByIdForUpdate(bookingId).orElse(null);
        LocalDateTime now = LocalDateTime.now();
        LocalDateTime providerDeadline = booking == null
                ? null : booking.getProviderDeadlineAt();
        if (providerDeadline == null && booking != null
                && booking.getScheduledStart() != null && booking.getCreatedAt() != null) {
            providerDeadline = BookingService.calculateProviderDeadline(
                    booking.getScheduledStart(), booking.getCreatedAt());
        }
        boolean approvalOverdue = booking != null
                && providerDeadline != null
                && !now.isBefore(providerDeadline);
        boolean appointmentPassed = booking != null
                && booking.getScheduledStart() != null
                && !now.isBefore(booking.getScheduledStart());

        if (booking == null
                || !BookingStatusEnum.PENDING_PROVIDER.name().equals(booking.getStatus())
                || (!approvalOverdue && !appointmentPassed)) {
            return;
        }

        String oldStatus = booking.getStatus();
        String cancellationReason = appointmentPassed
                ? "Lịch hẹn đã qua nhưng đối tác chưa tiếp nhận đơn hàng."
                : "Đối tác quá thời hạn duyệt đơn hàng.";
        String historyNote = appointmentPassed
                ? "Tự động hủy vì đã qua thời gian đặt nhưng đơn vẫn chưa được đối tác tiếp nhận."
                : "Tự động hủy vì đối tác quá thời hạn duyệt đơn hàng.";

        booking.setStatus(BookingStatusEnum.EXPIRED.name());
        booking.setUpdatedAt(now);
        booking.setCancelledAt(now);
        booking.setCancelReason(cancellationReason);

        Booking saved = bookingRepository.save(booking);

        bookingStatusHistoryRepository.save(BookingStatusHistory.builder()
                .booking(saved)
                .oldStatus(oldStatus)
                .newStatus(BookingStatusEnum.EXPIRED.name())
                .note(historyNote)
                .createdAt(now)
                .build());

        // Tự động tạo yêu cầu hoàn tiền nếu khách đã thanh toán online thành công
        List<Payment> payments = paymentRepository.findByBooking_Id(saved.getId());
        Payment paidOnline = payments.stream()
                .filter(this::isSuccessfulPayment)
                .filter(p -> !"CASH".equalsIgnoreCase(p.getPaymentProvider()))
                .findFirst()
                .orElse(null);
        boolean refundCreated = false;
        if (paidOnline != null && saved.getCustomer() != null
                && !cancellationRefundRepository.existsByBooking_Id(saved.getId())) {
            cancellationRefundRepository.save(CancellationRefund.builder()
                    .booking(saved)
                    .requestedBy(saved.getCustomer())
                    .requestedAmount(paidOnline.getAmount() != null ? paidOnline.getAmount() : saved.getTotalAmount())
                    .status("PENDING_REVIEW")
                    .cancellationReason("Hệ thống tự động tạo yêu cầu hoàn tiền do đơn quá hạn tiếp nhận: " + cancellationReason)
                    .requestedAt(now)
                    .build());
            refundCreated = true;
        }

        customerNotificationService.notifyCustomer(
                saved.getCustomer(),
                "BOOKING_EXPIRED",
                "Đơn hàng đã tự hủy",
                "Đơn " + saved.getBookingCode() + " đã tự hủy. " + cancellationReason
                        + (refundCreated ? " Yêu cầu hoàn tiền đã được tạo tự động để Admin xử lý." : ""),
                "BOOKING",
                saved.getId()
        );

        String adminMsg = "Đơn hàng #" + saved.getBookingCode() + " đã tự hủy. " + cancellationReason
                + (refundCreated ? " Đã tự động tạo yêu cầu hoàn tiền (chờ duyệt)." : "");

        if (saved.getPartner() != null && saved.getPartner().getUser() != null) {
            adminNotificationRepository.save(AdminNotification.builder()
                    .recipient(saved.getPartner().getUser())
                    .type("BOOKING_PROVIDER_EXPIRED")
                    .title("Đơn hàng quá hạn tiếp nhận")
                    .message(adminMsg)
                    .referenceType("BOOKING")
                    .referenceId(saved.getId())
                    .createdAt(now)
                    .build());
        }

        List<User> activeAdmins = userRepository.findByRoleIgnoreCaseAndStatusIgnoreCase("ADMIN", "ACTIVE");
        for (User admin : activeAdmins) {
            adminNotificationRepository.save(AdminNotification.builder()
                    .recipient(admin)
                    .type("BOOKING_PROVIDER_EXPIRED")
                    .title("Đơn hàng quá hạn tiếp nhận")
                    .message(adminMsg)
                    .referenceType("BOOKING")
                    .referenceId(saved.getId())
                    .createdAt(now)
                    .build());
        }

        rewardLifecycleService.processBooking(saved.getId());
    }

    private BookingStatusEnum determineNextStatus(
            BookingStatusEnum currentStatus,
            BookingActionEnum action) {

        return switch (currentStatus) {
            case PENDING_PAYMENT -> switch (action) {
                case CUSTOMER_PAY_SUCCESS -> BookingStatusEnum.PENDING_PROVIDER;
                case CANCEL -> BookingStatusEnum.CANCELLED;
                default -> invalidTransition(currentStatus, action);
            };

            case PENDING_PROVIDER -> switch (action) {
                case PROVIDER_ACCEPT -> BookingStatusEnum.CONFIRMED;
                case PROVIDER_REJECT -> BookingStatusEnum.REJECTED;
                case CANCEL -> BookingStatusEnum.CANCELLED;
                default -> invalidTransition(currentStatus, action);
            };

            case CONFIRMED -> switch (action) {
                case CANCEL -> BookingStatusEnum.CANCELLED;
                default -> invalidTransition(currentStatus, action);
            };

            case ASSIGNED -> switch (action) {
                case START_TRAVEL -> BookingStatusEnum.EN_ROUTE;
                case START_JOB -> BookingStatusEnum.IN_PROGRESS;
                case CANCEL -> BookingStatusEnum.CANCELLED;
                default -> invalidTransition(currentStatus, action);
            };

            case EN_ROUTE -> switch (action) {
                case START_TRAVEL -> BookingStatusEnum.EN_ROUTE;
                case START_JOB -> BookingStatusEnum.IN_PROGRESS;
                default -> invalidTransition(currentStatus, action);
            };

            case IN_PROGRESS -> switch (action) {
                case START_JOB -> BookingStatusEnum.IN_PROGRESS;
                case SUBMIT_COMPLETION -> BookingStatusEnum.PENDING_COMPLETION;
                default -> invalidTransition(currentStatus, action);
            };

            case PENDING_COMPLETION -> switch (action) {
                case CUSTOMER_ACCEPT -> BookingStatusEnum.COMPLETED;
                case CUSTOMER_CONFIRM_CASH_PAYMENT -> BookingStatusEnum.PENDING_COMPLETION;
                case PROVIDER_CONFIRM_CASH_PAYMENT -> BookingStatusEnum.COMPLETED;
                default -> invalidTransition(currentStatus, action);
            };

            default -> throw new ResponseStatusException(
                    HttpStatus.BAD_REQUEST,
                    "Đơn hàng đang ở trạng thái cuối ("
                            + currentStatus
                            + ") và không thể chuyển trạng thái tiếp."
            );
        };
    }

    private BookingStatusEnum invalidTransition(
            BookingStatusEnum currentStatus,
            BookingActionEnum action) {

        throw new ResponseStatusException(
                HttpStatus.BAD_REQUEST,
                "Hành động " + action
                        + " không được phép khi đơn ở trạng thái "
                        + currentStatus
        );
    }

    private void validateActorPermission(
            Booking booking,
            User user,
            BookingActionEnum action) {

        if (user == null) {
            if (action == BookingActionEnum.CUSTOMER_PAY_SUCCESS) {
                return;
            }

            throw new ResponseStatusException(
                    HttpStatus.UNAUTHORIZED,
                    "Yêu cầu đăng nhập để thực hiện hành động này."
            );
        }

        String role = normalizeRole(user.getRole());

        boolean isAdmin = isAdminRole(role);
        boolean isStaff = isStaffRole(role);

        boolean isCustomer = booking.getCustomer() != null
                && booking.getCustomer().getId().equals(user.getId());

        boolean isPartner = booking.getPartner() != null
                && booking.getPartner().getUser() != null
                && booking.getPartner().getUser().getId().equals(user.getId());

        boolean isAssignedCleaner = isAssignedCleaner(booking, user, role);

        switch (action) {
            case CUSTOMER_PAY_SUCCESS -> throw new ResponseStatusException(
                    HttpStatus.FORBIDDEN,
                    "Chỉ hệ thống thanh toán mới được xác nhận thanh toán thành công."
            );

            case CUSTOMER_ACCEPT -> {
                if (!isCustomer) {
                    throw new ResponseStatusException(
                            HttpStatus.FORBIDDEN,
                            "Chỉ khách hàng tạo đơn mới có quyền xác nhận hoàn thành."
                    );
                }
            }

            case CUSTOMER_CONFIRM_CASH_PAYMENT -> {
                if (!isCustomer) {
                    throw new ResponseStatusException(
                            HttpStatus.FORBIDDEN,
                            "Chỉ khách hàng của đơn mới có quyền xác nhận đã thanh toán tiền mặt."
                    );
                }
            }

            case PROVIDER_ACCEPT, PROVIDER_REJECT -> {
                if (!isPartner && !isAdmin) {
                    throw new ResponseStatusException(
                            HttpStatus.FORBIDDEN,
                            "Chỉ nhà cung cấp của đơn hàng hoặc Admin mới có quyền xử lý yêu cầu này."
                    );
                }
            }

            case ASSIGN_CLEANER -> throw new ResponseStatusException(
                    HttpStatus.BAD_REQUEST,
                    "Hãy sử dụng chức năng phân công nhân viên của nhà cung cấp để tạo bản ghi phân công thực tế."
            );

            case PROVIDER_CONFIRM_CASH_PAYMENT -> {
                if (!isPartner && !isAssignedCleaner) {
                    throw new ResponseStatusException(
                            HttpStatus.FORBIDDEN,
                            "Chỉ nhân viên được phân công hoặc nhà cung cấp của đơn mới có quyền xác nhận đã thu tiền mặt."
                    );
                }
            }

            case START_TRAVEL, START_JOB, SUBMIT_COMPLETION -> {
                if (!isPartner) {
                    throw new ResponseStatusException(
                            HttpStatus.FORBIDDEN,
                            "Cleaner phải cập nhật tiến độ thông qua phân công công việc."
                    );
                }
            }

            case CANCEL -> {
                if (!isCustomer && !isPartner && !isAdmin) {
                    throw new ResponseStatusException(
                            HttpStatus.FORBIDDEN,
                            "Bạn không có quyền hủy đơn hàng này."
                    );
                }

                String status = booking.getStatus() == null
                        ? ""
                        : booking.getStatus().toUpperCase(Locale.ROOT);

                if (isCustomer) {
                    boolean canCancel = switch (status) {
                        case "PENDING_PAYMENT", "PENDING_PROVIDER", "CONFIRMED", "ASSIGNED" -> true;
                        default -> false;
                    };

                    if (!canCancel) {
                        throw new ResponseStatusException(
                                HttpStatus.FORBIDDEN,
                                "Đơn đã bắt đầu di chuyển hoặc thực hiện dịch vụ. Vui lòng gửi khiếu nại để nhân viên hỗ trợ."
                        );
                    }
                }

                if (isPartner) {
                    boolean canCancel = switch (status) {
                        case "PENDING_PROVIDER", "CONFIRMED", "ASSIGNED" -> true;
                        default -> false;
                    };

                    if (!canCancel) {
                        throw new ResponseStatusException(
                                HttpStatus.FORBIDDEN,
                                "Nhà cung cấp không thể hủy đơn ở trạng thái hiện tại."
                        );
                    }
                }

                if (isAdmin
                        && (status.equals("COMPLETED")
                        || status.equals("CANCELLED")
                        || status.equals("REJECTED")
                        || status.equals("EXPIRED"))) {
                    throw new ResponseStatusException(
                            HttpStatus.CONFLICT,
                            "Không thể hủy đơn đã kết thúc."
                    );
                }
            }
        }
    }

    private boolean isAssignedCleaner(
            Booking booking,
            User user,
            String role) {

        if (!isCleanerRole(role)
                || booking == null
                || booking.getId() == null) {
            return false;
        }

        return bookingAssignmentRepository
                .findByBooking_IdOrderByIdAsc(booking.getId())
                .stream()
                .filter(assignment -> assignment.getEmployee() != null)
                .filter(assignment -> assignment.getEmployee().getUser() != null)
                .anyMatch(assignment ->
                        assignment.getEmployee().getUser().getId().equals(user.getId())
                                && "ACTIVE".equalsIgnoreCase(assignment.getEmployee().getStatus())
                                && "ACTIVE".equalsIgnoreCase(assignment.getEmployee().getUser().getStatus())
                                && (assignment.getStatus() == null
                                || "ASSIGNED".equalsIgnoreCase(assignment.getStatus())
                                || "ACCEPTED".equalsIgnoreCase(assignment.getStatus())
                                || "EN_ROUTE".equalsIgnoreCase(assignment.getStatus())
                                || "IN_PROGRESS".equalsIgnoreCase(assignment.getStatus())
                                || "WORK_SUBMITTED".equalsIgnoreCase(assignment.getStatus()))
                );
    }

    private String normalizeRole(String role) {
        return role == null
                ? ""
                : role.trim().toUpperCase(Locale.ROOT);
    }

    private boolean isAdminRole(String role) {
        return "ADMIN".equals(role)
                || "ROLE_ADMIN".equals(role);
    }

    private boolean isStaffRole(String role) {
        return isAdminRole(role)
                || "STAFF".equals(role)
                || "ROLE_STAFF".equals(role);
    }

    private boolean isCleanerRole(String role) {
        return "CLEANER".equals(role)
                || "ROLE_CLEANER".equals(role)
                || "EMPLOYEE".equals(role)
                || "ROLE_EMPLOYEE".equals(role);
    }

    public List<String> getAllowedActions(Booking booking, User user) {
        List<String> allowed = new ArrayList<>();

        if (booking == null || booking.getStatus() == null) {
            return allowed;
        }

        BookingStatusEnum status;

        try {
            status = BookingStatusEnum.valueOf(booking.getStatus());
        } catch (Exception e) {
            return allowed;
        }

        boolean isCustomer = user != null
                && booking.getCustomer() != null
                && booking.getCustomer().getId().equals(user.getId());

        boolean isPartner = user != null
                && booking.getPartner() != null
                && booking.getPartner().getUser() != null
                && booking.getPartner().getUser().getId().equals(user.getId());

        String role = user == null ? "" : normalizeRole(user.getRole());

        boolean isAdmin = isAdminRole(role);
        boolean isStaff = isStaffRole(role);
        boolean isCleaner = user != null
                && isAssignedCleaner(booking, user, role);

        String cashPaymentStatus = paymentRepository.findByBooking_Id(booking.getId()).stream()
                .filter(payment -> "CASH".equalsIgnoreCase(payment.getPaymentProvider()))
                .map(Payment::getStatus)
                .filter(value -> value != null)
                .findFirst()
                .orElse("");
        boolean cashBooking = !cashPaymentStatus.isBlank();

        switch (status) {
            case PENDING_PAYMENT -> {
                if (isCustomer || isAdmin) {
                    allowed.add(BookingActionEnum.CANCEL.name());
                }
            }

            case PENDING_PROVIDER -> {
                LocalDateTime nowCheck = LocalDateTime.now();
                LocalDateTime deadline = booking.getProviderDeadlineAt();
                boolean deadlineExpired = (deadline != null && !nowCheck.isBefore(deadline))
                        || (booking.getScheduledStart() != null && !nowCheck.isBefore(booking.getScheduledStart()));
                if ((isPartner || isAdmin) && !deadlineExpired) {
                    allowed.add(BookingActionEnum.PROVIDER_ACCEPT.name());
                }
                if (isPartner || isAdmin) {
                    allowed.add(BookingActionEnum.PROVIDER_REJECT.name());
                }

                if (isCustomer || isAdmin || isPartner) {
                    allowed.add(BookingActionEnum.CANCEL.name());
                }
            }

            case CONFIRMED -> {
                if (isCustomer || isAdmin || isPartner) {
                    allowed.add(BookingActionEnum.CANCEL.name());
                }
            }

            case ASSIGNED -> {
                if (isPartner) {
                    allowed.add(BookingActionEnum.START_TRAVEL.name());
                    allowed.add(BookingActionEnum.START_JOB.name());
                }

                if (isCustomer || isAdmin || isPartner) {
                    allowed.add(BookingActionEnum.CANCEL.name());
                }
            }

            case EN_ROUTE -> {
                if (isPartner) {
                    allowed.add(BookingActionEnum.START_JOB.name());
                }
            }

            case IN_PROGRESS -> {
                if (isPartner) {
                    allowed.add(BookingActionEnum.SUBMIT_COMPLETION.name());
                }
            }
            case PENDING_COMPLETION -> {
                if (isCustomer && (!cashBooking || "PENDING".equalsIgnoreCase(cashPaymentStatus))) {
                    allowed.add(BookingActionEnum.CUSTOMER_ACCEPT.name());
                }

                if (isCustomer && "CUSTOMER_ACCEPTED".equalsIgnoreCase(cashPaymentStatus)) {
                    allowed.add(BookingActionEnum.CUSTOMER_CONFIRM_CASH_PAYMENT.name());
                }

                if ((isPartner || isCleaner)
                        && "CUSTOMER_CONFIRMED".equalsIgnoreCase(cashPaymentStatus)) {
                    allowed.add(BookingActionEnum.PROVIDER_CONFIRM_CASH_PAYMENT.name());
                }
            }

            default -> {
            }
        }

        return allowed;
    }

    private void notifyCleanerCashPaymentConfirmed(Booking booking, LocalDateTime createdAt) {
        bookingAssignmentRepository.findByBooking_IdOrderByIdAsc(booking.getId()).stream()
                .filter(assignment -> assignment.getEmployee() != null
                        && assignment.getEmployee().getUser() != null
                        && !"CANCELLED".equalsIgnoreCase(assignment.getStatus())
                        && !"DECLINED".equalsIgnoreCase(assignment.getStatus()))
                .forEach(assignment -> adminNotificationRepository.save(AdminNotification.builder()
                        .recipient(assignment.getEmployee().getUser())
                        .type("CASH_PAYMENT_CUSTOMER_CONFIRMED")
                        .title("Khách đã xác nhận thanh toán đơn #" + booking.getBookingCode())
                        .message("Khách hàng đã nghiệm thu và xác nhận thanh toán tiền mặt. Vui lòng xác nhận đã nhận tiền để hoàn tất đơn.")
                        .referenceType("BOOKING_ASSIGNMENT")
                        .referenceId(assignment.getId())
                        .createdAt(createdAt)
                        .build()));
    }

    public BookingResponse mapToBookingResponse(Booking booking) {
        var items = bookingItemRepository
                .findByBookingId(booking.getId())
                .stream()
                .map(item -> BookingItemResponse.builder()
                        .id(item.getId())
                        .serviceId(item.getService() != null
                                ? item.getService().getId() : null)
                        .serviceName(item.getServiceName())
                        .packageId(item.getServicePackage() != null
                                ? item.getServicePackage().getId() : null)
                        .packageName(item.getServicePackage() != null
                                ? item.getServicePackage().getName() : null)
                        .quantity(item.getQuantity())
                        .employeeCount(item.getEmployeeCount())
                        .durationMinutes(item.getDurationMinutes())
                        .unitPrice(item.getUnitPrice())
                        .totalPrice(item.getTotalPrice())
                        .note(item.getNote())
                        .build())
                .collect(Collectors.toList());

        var historyList = bookingStatusHistoryRepository
                .findByBookingIdOrderByCreatedAtAsc(booking.getId())
                .stream()
                .map(h -> BookingStatusHistoryResponse.builder()
                        .id(h.getId())
                        .oldStatus(h.getOldStatus())
                        .newStatus(h.getNewStatus())
                        .changedById(h.getChangedBy() != null
                                ? h.getChangedBy().getId() : null)
                        .changedByName(h.getChangedBy() != null
                                ? h.getChangedBy().getFullName() : "Hệ thống")
                        .note(h.getNote())
                        .createdAt(h.getCreatedAt())
                        .build())
                .collect(Collectors.toList());

        String fullAddress = "";

        if (booking.getAddress() != null) {
            fullAddress = String.format("%s, %s, %s, %s",
                            booking.getAddress().getStreetAddress() != null
                                    ? booking.getAddress().getStreetAddress() : "",
                            booking.getAddress().getWard() != null
                                    ? booking.getAddress().getWard() : "",
                            booking.getAddress().getDistrict() != null
                                    ? booking.getAddress().getDistrict() : "",
                            booking.getAddress().getProvince() != null
                                    ? booking.getAddress().getProvince() : ""
                    ).replaceAll("^, |, $", "")
                    .replaceAll(", ,", ",");
        }

        List<Payment> payments = paymentRepository.findByBooking_Id(booking.getId());

        List<BookingPaymentSummaryResponse> paymentRecords = payments.stream()
                .map(payment -> BookingPaymentSummaryResponse.builder()
                        .id(payment.getId())
                        .method(payment.getPaymentMethod())
                        .provider(payment.getPaymentProvider())
                        .amount(payment.getAmount())
                        .status(payment.getStatus())
                        .createdAt(payment.getCreatedAt())
                        .paidAt(payment.getPaidAt())
                        .build())
                .toList();

        List<BookingRefundSummaryResponse> refundRecords = cancellationRefundRepository
                .findByBooking_IdOrderByRequestedAtAsc(booking.getId())
                .stream()
                .map(refund -> BookingRefundSummaryResponse.builder()
                        .id(refund.getId())
                        .requestedAmount(refund.getRequestedAmount())
                        .approvedAmount(refund.getApprovedAmount())
                        .status(refund.getStatus())
                        .requestedAt(refund.getRequestedAt())
                        .reviewedAt(refund.getReviewedAt())
                        .transferredAt(refund.getTransferredAt())
                        .build())
                .toList();

        boolean cashPayment = payments.stream()
                .anyMatch(payment ->
                        "CASH".equalsIgnoreCase(payment.getPaymentProvider())
                );

        boolean alreadyPaid = payments.stream().anyMatch(this::isSuccessfulPayment);

        String paymentMethod = cashPayment ? "CASH" : "VNPAY";
        String paymentStatus = alreadyPaid ? "PAID"
                : payments.stream().anyMatch(payment -> "REVIEW".equalsIgnoreCase(payment.getStatus())) ? "REVIEW"
                : payments.stream().anyMatch(payment -> List.of(
                        "PENDING", "CUSTOMER_ACCEPTED", "CUSTOMER_CONFIRMED"
                ).contains(payment.getStatus() == null ? "" : payment.getStatus().toUpperCase(Locale.ROOT))) ? "PENDING"
                : payments.stream().anyMatch(payment -> "FAILED".equalsIgnoreCase(payment.getStatus())) ? "FAILED"
                : "UNPAID";

        List<BookingAssignment> assignments = bookingAssignmentRepository.findByBooking_IdOrderByIdAsc(booking.getId());
        List<CleanerAssignmentResponse> assignmentResponses = assignments.stream()
                .map(a -> {
                    Employee emp = a.getEmployee();
                    User empUser = emp != null ? emp.getUser() : null;
                    return CleanerAssignmentResponse.builder()
                            .assignmentId(a.getId())
                            .assignmentStatus(a.getStatus())
                            .assignedAt(a.getAssignedAt())
                            .acceptedAt(a.getAcceptedAt())
                            .startedAt(a.getStartedAt())
                            .completedAt(a.getCompletedAt())
                            .assignmentNote(a.getNote())
                            .employeeId(emp != null ? emp.getId() : null)
                            .employeeCode(emp != null ? emp.getEmployeeCode() : null)
                            .employeeName(empUser != null ? empUser.getFullName() : null)
                            .employeePhone(empUser != null ? empUser.getPhone() : null)
                            .build();
                })
                .collect(Collectors.toList());

        BookingAssignment primaryAssignment = assignments.stream()
                .filter(a -> !"CANCELLED".equalsIgnoreCase(a.getStatus()) && !"DECLINED".equalsIgnoreCase(a.getStatus()))
                .findFirst()
                .orElse(null);

        String cleanerName = null;
        String cleanerPhone = null;
        String cleanerAvatar = null;
        java.math.BigDecimal cleanerRating = null;
        Integer cleanerCompletedJobs = null;

        if (primaryAssignment != null && primaryAssignment.getEmployee() != null) {
            Employee emp = primaryAssignment.getEmployee();
            User empUser = emp.getUser();
            if (empUser != null) {
                cleanerName = empUser.getFullName();
                cleanerPhone = empUser.getPhone();
                cleanerAvatar = empUser.getAvatarUrl();
            }
            cleanerCompletedJobs = emp.getTotalCompletedJobs();
            cleanerRating = emp.getRatingAverage();
        }

        java.math.BigDecimal subtotalVal = booking.getSubtotal() != null ? booking.getSubtotal() : java.math.BigDecimal.ZERO;
        java.math.BigDecimal discountVal = booking.getDiscountAmount() != null ? booking.getDiscountAmount() : java.math.BigDecimal.ZERO;
        java.math.BigDecimal pointsVal = booking.getPointsDiscount() != null ? booking.getPointsDiscount() : java.math.BigDecimal.ZERO;
        java.math.BigDecimal totalVal = booking.getTotalAmount() != null ? booking.getTotalAmount() : java.math.BigDecimal.ZERO;
        java.math.BigDecimal computedPlatformFee = totalVal.add(discountVal).add(pointsVal).subtract(subtotalVal);
        if (computedPlatformFee.signum() < 0) {
            computedPlatformFee = java.math.BigDecimal.ZERO;
        }

        return BookingResponse.builder()
                .cleanerName(cleanerName)
                .cleanerPhone(cleanerPhone)
                .cleanerAvatar(cleanerAvatar)
                .cleanerRating(cleanerRating)
                .cleanerCompletedJobs(cleanerCompletedJobs)
                .assignments(assignmentResponses)
                .id(booking.getId())
                .bookingCode(booking.getBookingCode())
                .customerId(booking.getCustomer() != null
                        ? booking.getCustomer().getId() : null)
                .customerName(booking.getCustomer() != null
                        ? booking.getCustomer().getFullName() : null)
                .customerPhone(booking.getCustomer() != null
                        ? booking.getCustomer().getPhone() : null)
                .partnerId(booking.getPartner() != null
                        ? booking.getPartner().getId() : null)
                .partnerName(booking.getPartner() != null
                        ? booking.getPartner().getBusinessName()
                        : "CleanMate Partner")
                .partnerPhone(booking.getPartner() != null && booking.getPartner().getUser() != null
                        ? booking.getPartner().getUser().getPhone() : null)
                .addressId(booking.getAddress() != null
                        ? booking.getAddress().getId() : null)
                .receiverName(booking.getReceiverNameSnapshot() != null
                        ? booking.getReceiverNameSnapshot()
                        : booking.getAddress() != null ? booking.getAddress().getReceiverName() : null)
                .receiverPhone(booking.getReceiverPhoneSnapshot() != null
                        ? booking.getReceiverPhoneSnapshot()
                        : booking.getAddress() != null ? booking.getAddress().getPhone() : null)
                .fullAddress(booking.getFullAddressSnapshot() != null
                        ? booking.getFullAddressSnapshot() : fullAddress)
                .latitude(booking.getLatitudeSnapshot() != null
                        ? booking.getLatitudeSnapshot()
                        : booking.getAddress() != null ? booking.getAddress().getLatitude() : null)
                .longitude(booking.getLongitudeSnapshot() != null
                        ? booking.getLongitudeSnapshot()
                        : booking.getAddress() != null ? booking.getAddress().getLongitude() : null)
                .scheduledStart(booking.getScheduledStart())
                .scheduledEnd(booking.getScheduledEnd())
                .subtotal(booking.getSubtotal())
                .discountAmount(booking.getDiscountAmount())
                .pointsDiscount(booking.getPointsDiscount())
                .platformFee(computedPlatformFee)
                .totalAmount(booking.getTotalAmount())
                .status(booking.getStatus())
                .paymentMethod(paymentMethod)
                .paymentStatus(paymentStatus)
                .customerNote(booking.getCustomerNote())
                .cancelReason(booking.getCancelReason())
                .holdExpiresAt(booking.getHoldExpiresAt())
                .providerDeadlineAt(booking.getProviderDeadlineAt())
                .version(booking.getVersion())
                .createdAt(booking.getCreatedAt())
                .completedAt(booking.getCompletedAt())
                .cancelledAt(booking.getCancelledAt())
                .items(items)
                .statusHistory(historyList)
                .paymentRecords(paymentRecords)
                .refundRecords(refundRecords)
                .build();
    }

    private boolean isSuccessfulPayment(Payment payment) {
        if (payment == null || payment.getStatus() == null) return false;
        return switch (payment.getStatus().trim().toUpperCase(Locale.ROOT)) {
            case "SUCCESS", "PAID", "SUCCESSFUL", "COMPLETED", "SUCCEEDED" -> true;
            default -> false;
        };
    }
}
