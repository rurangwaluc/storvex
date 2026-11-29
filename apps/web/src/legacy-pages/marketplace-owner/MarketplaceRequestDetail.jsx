// STORVEX_MP03V_FINAL_VISUAL
/* STORVEX_MP03_CONFIRMATION_MODAL */

import { useRef as useMP03ModalRef } from "react";

/* STORVEX_MP03_INTEGRATED_FULFILMENT */
/* STORVEX_MP03_CONTEXT_AWARE_LAYOUT */
/* STORVEX_MP03_FINAL_STRUCTURAL_ALIGNMENT */
import {
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  useEffect,
  useId,
  useMemo,
  useState,
} from "react";
import {
  Link,
  useParams,
} from "react-router-dom";
import toast from "react-hot-toast";

import {
  cancelOwnerMarketplaceRequest,
  reopenOwnerMarketplaceRequest,
  completeDeliveryOwnerMarketplaceRequest,
  completePickupOwnerMarketplaceRequest,
  confirmOwnerMarketplaceRequest,
  failDeliveryOwnerMarketplaceRequest,
  getOwnerMarketplaceRequest,
  getOwnerMarketplaceFinancialSummary,
  markOutForDeliveryOwnerMarketplaceRequest,
  markReadyOwnerMarketplaceRequest,
  rejectOwnerMarketplaceRequest,
  startPreparingOwnerMarketplaceRequest,
} from "../../services/marketplaceOwnerApi";
import {
  listBranches,
} from "../../services/branchApi";
import marketplaceQueryKeys from "../../lib/marketplaceQueryKeys";
import { web05FinancialDisplay } from "../../lib/marketplaceWeb05FinancialDisplay";
import { ArrowLeft, ClipboardList, User, Store, Truck, CalendarDays, ShoppingBag, Clock, MoreVertical, Package, Copy, Phone, MessageCircle, Mail, CheckCircle2, XCircle, Circle, RefreshCw, Receipt, AlertCircle } from "lucide-react";
import { getProductById } from "../../services/inventoryApi";
import { getCashDrawerStatus } from "../../services/cashDrawerApi";
import PremiumFilterSelect from "../inventory/PremiumFilterSelect";
import MarketplaceOwnerDispute from "./MarketplaceOwnerDispute";
import "./MarketplaceOwner.css";
import "./MarketplaceWeb05Visibility.css";
import "./MarketplaceOrderDetailsPremium.css";

function cleanString(value) {
  return String(value || "").trim();
}

function formatMoney(
  value,
  currency = "RWF",
) {
  const number = Number(value || 0);

  return `${currency} ${Math.round(
    Number.isFinite(number) ? number : 0,
  ).toLocaleString("en-US")}`;
}

function formatDateTime(value) {
  if (!value) return "—";

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return "—";
  }

  return date.toLocaleString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function statusLabel(value) {
  const labels = {
    REQUESTED: "New order request",
    CONFIRMED: "Confirmed",
    REJECTED: "Rejected",
    CANCELLED: "Cancelled",
    PREPARING: "Preparing",
    READY_FOR_PICKUP: "Ready for pickup",
    OUT_FOR_DELIVERY: "Out for delivery",
    DELIVERY_FAILED: "Delivery not completed",
    COMPLETED: "Completed",
  };

  return (
    labels[cleanString(value).toUpperCase()] ||
    "Unknown"
  );
}

function readableEnum(value) {
  return cleanString(value)
    .toLowerCase()
    .split("_")
    .filter(Boolean)
    .map(
      (word) =>
        word.charAt(0).toUpperCase() +
        word.slice(1),
    )
    .join(" ");
}

function normalizeWhatsAppPhone(value) {
  let digits = cleanString(value).replace(/\D/g, "");

  if (!digits) {
    return "";
  }

  if (digits.startsWith("0") && digits.length === 10) {
    digits = `250${digits.slice(1)}`;
  }

  if (digits.length === 9 && digits.startsWith("7")) {
    digits = `250${digits}`;
  }

  return digits;
}

function fulfilmentLabel(request) {
  if (request?.fulfilmentMethod === "DELIVERY") {
    if (request?.deliveryCoverage === "OUTSIDE_KIGALI") {
      return "Delivery outside Kigali";
    }

    return "Delivery in Kigali";
  }

  return "Store pickup";
}

function pickupLocationDetails(request) {
  const status = cleanString(
    request?.status,
  ).toUpperCase();

  if (
    request?.fulfilmentMethod !==
      "PICKUP" ||
    status === "REQUESTED"
  ) {
    return null;
  }

  const branch =
    request?.fulfilmentBranch;

  if (!branch) {
    return null;
  }

  const name = cleanString(
    branch.name,
  );

  const addressParts = [];

  [
    branch.address,
    branch.sector,
    branch.district,
  ].forEach((value) => {
    const cleaned = cleanString(value);

    if (
      cleaned &&
      !addressParts.some(
        (existing) =>
          existing.toLowerCase() ===
          cleaned.toLowerCase(),
      )
    ) {
      addressParts.push(cleaned);
    }
  });

  const phone = cleanString(
    branch.phone,
  );

  if (
    !name &&
    !addressParts.length &&
    !phone
  ) {
    return null;
  }

  return {
    name,
    address:
      addressParts.join(", "),
    phone,
  };
}

function requestProductWording(request) {
  const productCount = Array.isArray(request?.items)
    ? request.items.length
    : 0;

  const isMultiple = productCount > 1;

  return {
    isMultiple,
    product: isMultiple
      ? "products"
      : "product",
    productIs: isMultiple
      ? "products are"
      : "product is",
    productHas: isMultiple
      ? "products have"
      : "product has",
    requestedProducts: isMultiple
      ? "Order items"
      : "Order item",
    yourProducts: isMultiple
      ? "your products"
      : "your product",
    yourProductsSentence: isMultiple
      ? "Your products"
      : "Your product",
  };
}

function ownerReplyStatusMessage(request) {
  const status = cleanString(
    request?.status,
  ).toUpperCase();

  const {
    product,
    productIs,
    productHas,
    yourProducts,
    yourProductsSentence,
  } = requestProductWording(request);

  const messages = {
    REQUESTED:
      `We received your order request and are checking whether the ${productIs} available.`,

    CONFIRMED:
      `Your order has been confirmed. The ${productIs} available and ${productHas} been reserved for you.`,

    PREPARING:
      `We are preparing ${yourProducts}.`,

    READY_FOR_PICKUP:
      `${yourProductsSentence} ${
        product === "products"
          ? "are"
          : "is"
      } ready for pickup.`,

    OUT_FOR_DELIVERY:
      `${yourProductsSentence} ${
        product === "products"
          ? "are"
          : "is"
      } now out for delivery.`,

    DELIVERY_FAILED:
      "The delivery was not completed. Please contact us if you need more information.",

    COMPLETED:
      "Your order has been completed. Thank you for choosing us.",

    REJECTED:
      `We are sorry, but we are unable to fulfil your order for the requested ${product}.`,

    CANCELLED:
      "This order has been cancelled.",
  };

  return (
    messages[status] ||
    "We are contacting you with an update about your order."
  );
}

function buildOwnerMessage(
  request,
  {
    whatsapp = false,
  } = {},
) {
  const businessName =
    cleanString(request?.sellerNameSnapshot) ||
    cleanString(request?.seller?.name) ||
    "The store";

  const customerName =
    cleanString(request?.customerName) ||
    "Customer";

  const requestNumber =
    cleanString(request?.requestNumber);

  const items = Array.isArray(request?.items)
    ? request.items
    : [];

  const {
    requestedProducts,
  } = requestProductWording(request);

  const title = (value) =>
    whatsapp
      ? `*${value}*`
      : value;

  const lines = [
    `Hello ${customerName},`,
    "",
    `This is ${businessName} with an update about your order.`,
    "",
    title("Order number"),
    requestNumber,
    "",
    title("Status"),
    statusLabel(request?.status),
    "",
    ownerReplyStatusMessage(request),
    "",
    title(requestedProducts),
    "",
  ];

  items.forEach((item, index) => {
    const quantity = Number(
      item?.quantity || 0,
    );

    const productName =
      cleanString(
        item?.productTitleSnapshot,
      ) ||
      `Product ${index + 1}`;

    lines.push(
      whatsapp
        ? `*${index + 1}. ${productName}*`
        : `${index + 1}. ${productName}`,
      "",
      title("Quantity"),
      String(quantity),
      "",
      title("Amount"),
      formatMoney(
        item?.lineTotal,
        request?.currency,
      ),
    );

    if (
      cleanString(
        item?.productUrlSnapshot,
      )
    ) {
      lines.push(
        "",
        title("View product"),
        cleanString(
          item.productUrlSnapshot,
        ),
      );
    }

    lines.push("");
  });

  lines.push(
    title("Total"),
    formatMoney(
      request?.total,
      request?.currency,
    ),
    "",
    title("Fulfilment"),
    fulfilmentLabel(request),
  );

  const pickupLocation =
    pickupLocationDetails(request);

  if (pickupLocation) {
    lines.push(
      "",
      title("Pickup location"),
    );

    if (pickupLocation.name) {
      lines.push(
        pickupLocation.name,
      );
    }

    if (pickupLocation.address) {
      lines.push(
        "",
        title("Address"),
        pickupLocation.address,
      );
    }

    if (pickupLocation.phone) {
      lines.push(
        "",
        title("Phone"),
        pickupLocation.phone,
      );
    }
  }

  if (
    request?.fulfilmentMethod ===
      "DELIVERY" &&
    cleanString(
      request?.deliveryAddress,
    )
  ) {
    lines.push(
      "",
      title("Delivery address"),
      cleanString(
        request.deliveryAddress,
      ),
    );
  }

  if (
    request?.fulfilmentMethod ===
      "DELIVERY" &&
    cleanString(
      request?.deliveryDistrict,
    )
  ) {
    lines.push(
      "",
      title("District"),
      cleanString(
        request.deliveryDistrict,
      ),
    );
  }

  if (
    request?.fulfilmentMethod ===
      "DELIVERY" &&
    cleanString(
      request?.deliverySector,
    )
  ) {
    lines.push(
      "",
      title("Sector"),
      cleanString(
        request.deliverySector,
      ),
    );
  }

  lines.push(
    "",
    statusLabel(request?.status) ===
      "New order"
      ? "Please reply to confirm that you would like us to continue with this order request."
      : "Please reply here if you need any help.",
    "",
    "Thank you,",
    businessName,
  );

  return lines.join("\n");
}

function buildOwnerWhatsAppMessage(request) {
  return buildOwnerMessage(
    request,
    {
      whatsapp: true,
    },
  );
}

function buildOwnerEmailMessage(request) {
  return buildOwnerMessage(
    request,
    {
      whatsapp: false,
    },
  );
}

function buildOwnerEmailSubject(request) {
  const businessName =
    cleanString(request?.sellerNameSnapshot) ||
    cleanString(request?.seller?.name) ||
    "Store";

  return `${businessName} — Order ${cleanString(
    request?.requestNumber,
  )}`;
}

function DetailSkeleton() {
  return (
    <div className="svx-market-owner-detail-grid">
      <div className="svx-market-owner-detail-main">
        {Array.from({ length: 3 }).map(
          (_, index) => (
            <section
              key={index}
              className="svx-market-owner-detail-card is-loading"
            >
              <div className="svx-market-owner-skeleton is-wide" />
              <div className="svx-market-owner-skeleton" />
              <div className="svx-market-owner-skeleton" />
            </section>
          ),
        )}
      </div>

      <aside className="svx-market-owner-detail-side">
        <section className="svx-market-owner-detail-card is-loading">
          <div className="svx-market-owner-skeleton is-wide" />
          <div className="svx-market-owner-skeleton" />
          <div className="svx-market-owner-skeleton" />
        </section>
      </aside>
    </div>
  );
}

export default function MarketplaceRequestDetail() {
  const { requestId } = useParams();
  const queryClient = useQueryClient();
  const [financialOrderId, setFinancialOrderId] = useState(null);

  const [request, setRequest] =
    useState(null);

  const [actionBusy, setActionBusy] =
    useState(false);

  const [pendingAction, setPendingActionValue] = useState("");
  const [modalError,setModalError]=useState("");
  const [reopenReason,setReopenReason]=useState("");
  const [customerAgreementConfirmed,setCustomerAgreementConfirmed]=useState(false);
  function setPendingAction(value){setModalError("");if(["COMPLETE_PICKUP","COMPLETE_DELIVERY"].includes(value)){setCompletionPaymentMethod("");setCompletionPaymentReference("");}setPendingActionValue(value);}
  function showActionError(message){setModalError(String(message));toast.error(message);}

  const [completionPaymentMethod, setCompletionPaymentMethod] =
    useState("");
  const [completionPaymentReference, setCompletionPaymentReference] =
    useState("");

  const [
    deliveryFailureReason,
    setDeliveryFailureReason,
  ] = useState(
    "CUSTOMER_UNREACHABLE",
  );

  const [
    deliveryFailureNote,
    setDeliveryFailureNote,
  ] = useState("");

  const [deliveryFee, setDeliveryFee] =
    useState("");
  const [branches, setBranches] =
    useState([]);
  const [
    fulfilmentBranchId,
    setFulfilmentBranchId,
  ] = useState("");

  const cashBranchId = request?.fulfilmentBranchId;
  const cashSelected = ["COMPLETE_PICKUP", "COMPLETE_DELIVERY"].includes(pendingAction) && completionPaymentMethod === "CASH";
  const cashStatus = useQuery({
    queryKey: ["mp03f-drawer", request?.tenantId, cashBranchId, request?.id],
    queryFn: () => getCashDrawerStatus({branchId:cashBranchId},{branchId:cashBranchId}),
    enabled: Boolean(cashSelected && cashBranchId),
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
    refetchInterval: cashSelected ? 5000 : false,
    retry: false,
  });
  const cashReady = Boolean(cashBranchId && cashStatus.isSuccess && !cashStatus.isError && cashStatus.data?.openSession?.id);
  const cashBlocked = cashSelected && !cashReady;
  const requestQuery = useQuery({
    queryKey:
      marketplaceQueryKeys.ownerRequestDetail(
        requestId,
      ),
    queryFn: async () => {
      const [
        result,
        branchResult,
      ] = await Promise.all([
        getOwnerMarketplaceRequest(
          requestId,
        ),
        listBranches(),
      ]);

      return {
        request:
          result?.request || null,
        branches:
          Array.isArray(
            branchResult?.branches,
          )
            ? branchResult.branches.filter(
                (branch) =>
                  branch?.status ===
                  "ACTIVE",
              )
            : [],
      };
    },
    enabled: Boolean(requestId),
    staleTime: 30_000,
    gcTime: 10 * 60_000,
    retry: 1,
    refetchOnWindowFocus: false,
  });

  useEffect(() => {
    if (!requestQuery.data) {
      return;
    }

    const nextRequest =
      requestQuery.data.request || null;

    const activeBranches =
      requestQuery.data.branches || [];

    setRequest(nextRequest);
    setBranches(activeBranches);

    setFulfilmentBranchId(
      nextRequest?.fulfilmentBranchId ||
        activeBranches.find(
          (branch) =>
            branch?.isMain,
        )?.id ||
        activeBranches[0]?.id ||
        "",
    );
  }, [requestQuery.data]);

  useEffect(() => {
    if (!requestQuery.isError) {
      return;
    }

    console.error(requestQuery.error);

    toast.error(
      requestQuery.error?.message ||
        "Failed to load customer order",
    );

    setRequest(null);
  }, [
    requestQuery.error,
    requestQuery.isError,
  ]);

  const financialQuery = useQuery({
    queryKey: ["web05", "owner-financial", request?.tenantId, request?.id],
    queryFn: () => getOwnerMarketplaceFinancialSummary(request.tenantId, request.id),
    enabled: Boolean(request?.tenantId && request?.id),
    staleTime: 60_000,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const financialDisplay = web05FinancialDisplay(
    financialQuery.isError || financialQuery.isFetching
      ? null : financialQuery.data,
    request?.currency,
    request?.id
  );

  const loading =
    requestQuery.isPending;

  function synchronizeRequest(
    nextRequest,
  ) {
    if (!nextRequest?.id) {
      return;
    }

    setRequest(nextRequest);

    queryClient.setQueryData(
      marketplaceQueryKeys.ownerRequestDetail(
        nextRequest.id,
      ),
      (current) => ({
        request: nextRequest,
        branches:
          current?.branches || branches,
      }),
    );

    void queryClient.invalidateQueries({
      queryKey:
        marketplaceQueryKeys.ownerRequestLists(),
    });

    void queryClient.invalidateQueries({
      queryKey:
        marketplaceQueryKeys.ownerAnalytics(),
    });
  }

  const itemCount = useMemo(
    () =>
      Array.isArray(request?.items)
        ? request.items.reduce(
            (sum, item) =>
              sum +
              Number(item.quantity || 0),
            0,
          )
        : 0,
    [request],
  );

  const isNewRequest =
    cleanString(request?.status).toUpperCase() ===
    "REQUESTED";

  const requiresDeliveryFee =
    request?.fulfilmentMethod === "DELIVERY" &&
    request?.deliveryCoverage ===
      "OUTSIDE_KIGALI";

  async function handleConfirmRequest() {
    if (!request || actionBusy) {
      return;
    }

    const payload = {
      fulfilmentBranchId,
    };

    if (!fulfilmentBranchId) {
      showActionError(
        "Choose the location fulfilling this order.",
      );
      return;
    }

    if (requiresDeliveryFee) {
      const amount = Number(deliveryFee);

      if (
        deliveryFee === "" ||
        !Number.isFinite(amount) ||
        amount < 0
      ) {
        showActionError(
          "Enter a valid delivery cost before confirming.",
        );
        return;
      }

      payload.deliveryFee = amount;
    }

    try {
      setActionBusy(true);

      const result =
        await confirmOwnerMarketplaceRequest(
          request.id,
          payload,
        );

      synchronizeRequest(
        result?.request || request,
      );

      setPendingAction("");

      toast.success(
        "Order confirmed and stock reserved.",
      );
    } catch (error) {
      console.error(error);

      showActionError(
        error?.message ||
          "Failed to confirm order",
      );
    } finally {
      setActionBusy(false);
    }
  }

  async function handleStatusAction(
    action,
  ) {
    if (!request || actionBusy) {
      return;
    }

    const actions = {
      START_PREPARING: {
        run:
          startPreparingOwnerMarketplaceRequest,
        success:
          "Order marked as preparing.",
        fallback:
          "Failed to start preparing order",
      },
      READY_FOR_PICKUP: {
        run:
          markReadyOwnerMarketplaceRequest,
        success:
          "Order is ready for pickup.",
        fallback:
          "Failed to mark order ready",
      },
      OUT_FOR_DELIVERY: {
        run:
          markOutForDeliveryOwnerMarketplaceRequest,
        success:
          "Order is out for delivery.",
        fallback:
          "Failed to mark order out for delivery",
      },
      CANCEL: {
        run:
          cancelOwnerMarketplaceRequest,
        success:
          "Order cancelled and reserved stock released.",
        fallback:
          "Failed to cancel order",
      },
    };

    const config = actions[action];

    if (!config) {
      return;
    }

    try {
      setActionBusy(true);

      const result =
        await config.run(
          request.id,
        );

      synchronizeRequest(
        result?.request || request,
      );

      setPendingAction("");

      toast.success(config.success);
    } catch (error) {
      console.error(error);

      showActionError(
        error?.message ||
          config.fallback,
      );
    } finally {
      setActionBusy(false);
    }
  }

  async function handleCompletePickup() {
    if (
      !request ||
      actionBusy ||
      request.status !== "READY_FOR_PICKUP"
    ) {
      return;
    }

    const paymentMethod = String(
      completionPaymentMethod || "",
    )
      .trim()
      .toUpperCase();

    if (
      ![
        "CASH",
        "MOMO",
        "BANK",
        "OTHER",
      ].includes(paymentMethod)
    ) {
      showActionError(
        "Choose how the payment was received.",
      );
      return;
    }

    try {
      setActionBusy(true);
      if (paymentMethod === "CASH") {
        if (!cashBranchId) { showActionError("Fulfilment location is missing."); return; }
        const status = await cashStatus.refetch();
        if (!status.isSuccess || status.isError || !status.data?.openSession?.id) {
          showActionError("Open the cash drawer at the fulfilment location before completing this cash order."); return;
        }
      }

      const result =
        await completePickupOwnerMarketplaceRequest(
          request.id,
          {
            paymentMethod,
            paymentReference:
              completionPaymentReference.trim() ||
              undefined,
          },
        );

      synchronizeRequest(
        result?.request || request,
      );

      setPendingAction("");
      setCompletionPaymentReference("");

      toast.success(
        result?.alreadyCompleted
          ? "This pickup was already completed."
          : "Pickup completed and sale recorded.",
      );
    } catch (error) {
      console.error(error);

      showActionError(
        error?.message ||
          "Failed to complete pickup",
      );
    } finally {
      setActionBusy(false);
    }
  }

  async function handleCompleteDelivery() {
    if (
      !request ||
      actionBusy ||
      request.status !==
        "OUT_FOR_DELIVERY"
    ) {
      return;
    }

    const paymentMethod = String(
      completionPaymentMethod || "",
    )
      .trim()
      .toUpperCase();

    if (
      ![
        "CASH",
        "MOMO",
        "BANK",
        "OTHER",
      ].includes(paymentMethod)
    ) {
      showActionError(
        "Choose how the payment was received.",
      );
      return;
    }

    try {
      setActionBusy(true);
      if (paymentMethod === "CASH") {
        if (!cashBranchId) { showActionError("Fulfilment location is missing."); return; }
        const status = await cashStatus.refetch();
        if (!status.isSuccess || status.isError || !status.data?.openSession?.id) {
          showActionError("Open the cash drawer at the fulfilment location before completing this cash order."); return;
        }
      }

      const result =
        await completeDeliveryOwnerMarketplaceRequest(
          request.id,
          {
            paymentMethod,
            paymentReference:
              completionPaymentReference.trim() ||
              undefined,
          },
        );

      synchronizeRequest(
        result?.request || request,
      );

      setPendingAction("");
      setCompletionPaymentReference("");

      toast.success(
        result?.alreadyCompleted
          ? "This delivery was already completed."
          : "Delivery completed and sale recorded.",
      );
    } catch (error) {
      console.error(error);

      showActionError(
        error?.message ||
          "Failed to complete delivery",
      );
    } finally {
      setActionBusy(false);
    }
  }

  async function handleFailedDelivery() {
    if (
      !request ||
      actionBusy ||
      request.status !==
        "OUT_FOR_DELIVERY"
    ) {
      return;
    }

    const reason = cleanString(
      deliveryFailureReason,
    ).toUpperCase();

    if (
      ![
        "CUSTOMER_REFUSED",
        "CUSTOMER_UNREACHABLE",
        "WRONG_ADDRESS",
        "DELIVERY_ATTEMPT_FAILED",
        "OTHER",
      ].includes(reason)
    ) {
      showActionError(
        "Choose why the delivery was not completed.",
      );
      return;
    }

    try {
      setActionBusy(true);

      const result =
        await failDeliveryOwnerMarketplaceRequest(
          request.id,
          {
            deliveryFailureReason:
              reason,
            deliveryFailureNote:
              deliveryFailureNote.trim() ||
              undefined,
          },
        );

      synchronizeRequest(
        result?.request || request,
      );

      setPendingAction("");
      setDeliveryFailureNote("");

      toast.success(
        result?.alreadyFailed
          ? "This delivery was already closed."
          : "Delivery closed and reserved stock released.",
      );
    } catch (error) {
      console.error(error);

      showActionError(
        error?.message ||
          "Failed to close delivery",
      );
    } finally {
      setActionBusy(false);
    }
  }

  async function handleRejectRequest() {
    if (!request || actionBusy) {
      return;
    }

    try {
      setActionBusy(true);

      const result =
        await rejectOwnerMarketplaceRequest(
          request.id,
        );

      synchronizeRequest(
        result?.request || request,
      );

      setPendingAction("");

      toast.success(
        "Order rejected.",
      );
    } catch (error) {
      console.error(error);

      showActionError(
        error?.message ||
          "Failed to reject order",
      );
    } finally {
      setActionBusy(false);
    }
  }

  return (
    <div className="svx-market-owner-page svx-market-owner-detail-page">
      <div className="svx-market-owner-shell">
        <div className="svx-mp03-heading">
          <nav aria-label="Breadcrumb"><Link to="/app/marketplace">Marketplace</Link><span> / </span><Link to="/app/marketplace">Orders</Link><span> / Order details</span></nav>
          <div className="svx-mp03-heading-row">
            <Link className="svx-mp03-back" to="/app/marketplace" aria-label="Back to orders"><ArrowLeft size={20}/></Link>
            <div><h1>Order details</h1><p>View order information, items, customer and activity.</p></div>
            
            {/* STORVEX_MP03_VISIBLE_REOPEN */}
            {request?.status === "CANCELLED" && (
              <button
                type="button"
                className="svx-mp03-visible-reopen"
                disabled={actionBusy}
                onClick={() => {
                  setReopenReason("");
                  setCustomerAgreementConfirmed(false);
                  setPendingAction("REOPEN");
                }}
              >
                <RefreshCw size={17} aria-hidden="true" />
                Reopen order
              </button>
            )}
            {request?.requestNumber && <details className="svx-mp03-menu"><summary aria-label="Order actions"><MoreVertical size={20}/></summary><button type="button" onClick={async()=>{try{await navigator.clipboard.writeText(request.requestNumber);toast.success("Order reference copied");}catch{toast.error("Unable to copy order reference");}}}><Copy size={16}/> Copy reference</button><button type="button" onClick={(event)=>{setFinancialOrderId(request.id);event.currentTarget.closest("details")?.removeAttribute("open");}}>Financial records</button></details>}
          </div>
        </div>

        {request && pendingAction === "REOPEN" && <MP03ConfirmationModal action="REOPEN" busy={actionBusy} error={modalError} submitDisabled={reopenReason.trim().length<5} onClose={()=>setPendingAction("")} onConfirm={async()=>{if(actionBusy)return;setActionBusy(true);try{const result=await reopenOwnerMarketplaceRequest(request.id,{reason:reopenReason.trim(),customerAgreementConfirmed});synchronizeRequest(result.request);setPendingAction("");toast.success("Order reopened");}catch(error){showActionError(error?.message||"Unable to reopen order");}finally{setActionBusy(false);}}}>
          <p><strong>{request.requestNumber}</strong> / Cancelled → Requested</p>
          <label className="svx-mp03-field">Reason for reopening <textarea required minLength={5} maxLength={500} rows={4} value={reopenReason} onChange={event=>setReopenReason(event.target.value)} disabled={actionBusy} placeholder="Explain why this order should be reopened" /></label>

          {/* STORVEX_MP03_OWNER_HISTORICAL_AUTHORIZATION */}
          <label style={{
            display:"flex",
            alignItems:"flex-start",
            gap:10,
            marginTop:12,
            fontSize:13,
            lineHeight:1.6,
            cursor:"pointer"
          }}>
            <input
              type="checkbox"
              checked={customerAgreementConfirmed}
              onChange={event=>
                setCustomerAgreementConfirmed(
                  event.target.checked
                )
              }
              disabled={actionBusy}
              style={{
                accentColor:"#FF5961",
                width:18,
                height:18,
                flexShrink:0,
                marginTop:2
              }}
            />
            <span>
              I confirm that the customer agrees to
              resume this order.
            </span>
          </label>

        </MP03ConfirmationModal>}
        {loading ? (
          <DetailSkeleton />
        ) : !request ? (
          <section className="svx-market-owner-empty">
            <div aria-hidden="true">?</div>

            <h2>Order not found</h2>

            <p>
              This order may have been removed
              or belongs to another business.
            </p>

            <Link to="/app/marketplace">
              Return to orders
            </Link>
          </section>
        ) : (
          <>
            <section className={`svx-market-owner-detail-hero svx-mp03-hero is-${cleanString(request.status).toLowerCase()}`}>
              <div className="svx-mp03-identity"><div className="svx-mp03-identity-icon"><ClipboardList size={24}/></div><div><small>Order #</small><h2>{request.requestNumber}</h2></div><span className={`svx-market-owner-status is-${cleanString(request.status).toLowerCase()}`}>{request.status === "REQUESTED" ? "New" : statusLabel(request.status)}</span></div>
              <div className="svx-mp03-facts">


                <div><CalendarDays size={20}/><div><small>Date &amp; time</small><strong>{mp03Date(request.submittedAt,request.sellerTimezone)}</strong></div></div>
                <div className="svx-mp03-hero-total"><div><small>Order total</small><strong>{formatMoney(request.total,request.currency)}</strong></div></div>
              </div>
            </section>

            <div className="svx-market-owner-detail-grid svx-mp03-grid svx-mp03-final-structure svx-mp03-integrated-layout">
              <main className="svx-mp03-main">
                <section className="svx-market-owner-detail-card svx-mp03-items">
                  <header><h3><ShoppingBag size={20}/> Ordered items ({itemCount})</h3></header>

                  <div className="svx-market-owner-items">
                    {request.items.map((item) => (
                      <article key={item.id} className="svx-mp03-compact-item">
                        <div className="svx-market-owner-product-image">
                          <MP03ItemImage item={item}/>
                        </div>
                        <div className="svx-mp03-item-copy">
                          <strong>{item.productTitleSnapshot}</strong>
                          <p>Unit price: {formatMoney(item.unitPrice, request.currency)}</p>
                          <p>Quantity: {item.quantity}</p>
                        </div>
                        <div className="svx-mp03-item-amount">
                          <span>Amount</span>
                          <strong>{formatMoney(item.lineTotal, request.currency)}</strong>
                        </div>
                      </article>
                    ))}
                  </div>
                  <div className="svx-mp03-summary svx-mp03-integrated-summary">


                  <div className="svx-market-owner-money-list">
                    <div>
                      <span>Product subtotal</span>
                      <strong>
                        {formatMoney(
                          request.subtotal,
                          request.currency,
                        )}
                      </strong>
                    </div>

                    <div>
                      <span>Delivery</span>
                      <strong>
                        {formatMoney(
                          request.deliveryFee,
                          request.currency,
                        )}
                      </strong>
                    </div>

                    <div className="is-total">
                      <span>Order total</span>
                      <strong>
                        {formatMoney(
                          request.total,
                          request.currency,
                        )}
                      </strong>
                    </div>
                  </div>
                  </div>
                </section>
                <OrderActivity request={request}/>
              </main>
              <aside className="svx-mp03-side">
                <section className="svx-market-owner-detail-card svx-mp03-customer">
                  <header><h3><User size={20}/> Customer information</h3></header>

                  <div className="svx-market-owner-info-grid"><div><span>Name</span><strong>{request.customerName || "Not provided"}</strong></div>
                    <div>
                      <span>Phone</span>
                      <strong>
                        {request.customerPhone ||
                          "Not provided"}
                      </strong>
                      <div className="svx-mp03-inline-links">{request.customerPhone ? (
                      <a className="svx-mp03-inline-contact" aria-label="Call customer" title="Call customer"
                        href={`tel:${request.customerPhone}`}
                      ><Phone size={17} aria-hidden="true"/></a>
                    ) : null}
{request.customerPhone ? (
                      <a className="svx-mp03-inline-contact" aria-label="Open WhatsApp" title="Open WhatsApp"
                        href={`https://wa.me/${normalizeWhatsAppPhone(
                          request.customerPhone,
                        )}?text=${encodeURIComponent(
                          buildOwnerWhatsAppMessage(
                            request,
                          ),
                        )}`}
                        target="_blank"
                        rel="noreferrer"
                      ><MessageCircle size={17} aria-hidden="true"/></a>
                    ) : null}</div>
                    </div>

                    <div>
                      <span>Email</span>
                      <strong>
                        {request.customerEmail ||
                          "Not provided"}
                      </strong>
                      <div className="svx-mp03-inline-links">{request.customerEmail ? (
                      <a className="svx-mp03-inline-contact" aria-label="Send email" title="Send email"
                        href={`mailto:${encodeURIComponent(
                          request.customerEmail,
                        )}?subject=${encodeURIComponent(
                          buildOwnerEmailSubject(request),
                        )}&body=${encodeURIComponent(
                          buildOwnerEmailMessage(
                            request,
                          ),
                        )}`}
                      ><Mail size={17} aria-hidden="true"/></a>
                    ) : null}</div>
                    </div>

                    {cleanString(request.customerNote) && <div>
                      <span>Customer note</span>
                      <strong>{request.customerNote}</strong>
                    </div>}
                  </div>

                  {request.sale?.customerId ? <div className="svx-market-owner-contact-actions">
                      {request.sale?.customerId ? (
                        <Link
                          to={`/app/customers/${request.sale.customerId}`}
                        >
                          Open customer
                        </Link>
                      ) : null}






                  </div> : null}
                </section>
                <section className="svx-market-owner-detail-card svx-mp03-fulfilment svx-mp03-integrated-fulfilment">
                  <header><h3><Store size={20}/> Fulfilment information</h3></header>

                  <div className="svx-market-owner-info-grid">
                    <div><span>Method</span><strong>{fulfilmentLabel(request)}</strong></div>
                    {!isNewRequest && (
                      <div>
                        <span>Location</span>
                        <strong>{request.fulfilmentBranch?.name || "Not assigned"}</strong>
                      </div>
                    )}
                    {request.fulfilmentMethod === "DELIVERY" ? <>
                      <div><span>Area</span><strong>{request.deliveryCoverage ? readableEnum(request.deliveryCoverage) : request.deliveryArea || "Not provided"}</strong></div>
                      <div><span>District</span><strong>{request.deliveryDistrict || "Not provided"}</strong></div>
                      <div><span>Sector</span><strong>{request.deliverySector || "Not provided"}</strong></div>
                      <div className="is-wide"><span>Delivery address</span><strong>{request.deliveryAddress || "Not provided"}</strong></div>
                    </> : pickupLocationDetails(request)?.address ? <div className="is-wide"><span>Pickup address</span><strong>{pickupLocationDetails(request).address}</strong></div> : null}
                  </div>
                {/* STORVEX_MP03_CONTEXTUAL_STATUS_PANEL */}
                {(
                  !["CANCELLED", "REJECTED", "COMPLETED"].includes(request.status)
                  || (request.status === "COMPLETED" && request.sale?.id)
                ) && (
                <section className={`svx-market-owner-next-step svx-mp03-actions is-${cleanString(request.status).toLowerCase()}`}>
                  {isNewRequest ? (
                    <>




                      <p>
                        Confirming this order reserves its stock.
                      </p>

                      <div className="svx-mp03-field"><PremiumFilterSelect label="Fulfilment location" value={fulfilmentBranchId} options={[{value:"",label:"Choose location"},...branches.map(branch=>({value:branch.id,label:branch.name+(branch.isMain?" / Main":"")}))]} onChange={setFulfilmentBranchId} disabled={actionBusy}/>

                        <MP03StockPreview key={`${request.tenantId}/${request.id}/${fulfilmentBranchId}`} request={request} branchId={fulfilmentBranchId}/>
                      </div>



                      {requiresDeliveryFee ? (
                        <label className="svx-market-owner-delivery-fee">
                          <span>
                            Delivery cost
                          </span>

                          <div>
                            <strong>
                              {request.currency ||
                                "RWF"}
                            </strong>

                            <input
                              type="number"
                              min="0"
                              step="1"
                              inputMode="decimal"
                              value={deliveryFee}
                              onChange={(event) =>
                                setDeliveryFee(
                                  event.target.value,
                                )
                              }
                              placeholder="0"
                              disabled={actionBusy}
                            />
                          </div>

                          <small>
                            The customer will see this
                            amount when the order is
                            confirmed.
                          </small>
                        </label>
                      ) : null}

                      <div className="svx-market-owner-request-actions">
                        <button
                          type="button"
                          className="svx-market-owner-action-button is-reject"
                          onClick={() =>
                            setPendingAction(
                              "REJECT",
                            )
                          }
                          disabled={actionBusy}
                        >
                          Reject order
                        </button>

                        <button
                          type="button"
                          className="svx-market-owner-action-button is-confirm"
                          onClick={() =>
                            setPendingAction(
                              "CONFIRM",
                            )
                          }
                          disabled={actionBusy}
                        >
                          Confirm order
                        </button>
                      </div>

                      {["CONFIRM","REJECT"].includes(pendingAction) && (
                        <MP03ConfirmationModal
                          key={request.id + ":" + pendingAction}
                          action={pendingAction}
                          busy={actionBusy}
                          error={modalError}
                          requestNumber={request.requestNumber}
                          fulfilment={fulfilmentLabel(request)}
                          onClose={()=>setPendingAction("")}
                          onConfirm={
                            pendingAction === "CONFIRM"
                              ? handleConfirmRequest
                              : handleRejectRequest
                          }
                        />
                      )}
                    </>
                  ) : (
                    <>


                      {!["COMPLETED","READY_FOR_PICKUP","OUT_FOR_DELIVERY"].includes(request.status) && (
                        <>
                      <h3>
                        {request.status === "CANCELLED" ? "Order cancelled" : request.status === "REJECTED" ? "Order rejected" : statusLabel(request.status)}
                      </h3>

                      <p>
                        {request.status ===
                        "CONFIRMED"
                          ? "Stock is reserved for this order. No sale has been created yet."
                          : ownerReplyStatusMessage(
                              request,
                            )}
                      </p>
                        </>
                      )}

                      {[
                        "CONFIRMED",
                        "PREPARING",
                      ].includes(
                        request.status,
                      ) ? (
                        <>
                          <div className="svx-market-owner-request-actions">
                            <button
                              type="button"
                              className="svx-market-owner-action-button is-reject"
                              onClick={() =>
                                setPendingAction(
                                  "CANCEL",
                                )
                              }
                              disabled={
                                actionBusy
                              }
                            >
                              Cancel order
                            </button>

                            {request.fulfilmentMethod ===
                              "PICKUP" ? (
                              <button
                                type="button"
                                className="svx-market-owner-action-button is-confirm"
                                onClick={() =>
                                  setPendingAction(
                                    "READY_FOR_PICKUP",
                                  )
                                }
                                disabled={
                                  actionBusy
                                }
                              >
                                Mark ready for pickup
                              </button>
                            ) : (
                              <button
                                type="button"
                                className="svx-market-owner-action-button is-confirm"
                                onClick={() =>
                                  setPendingAction(
                                    "OUT_FOR_DELIVERY",
                                  )
                                }
                                disabled={
                                  actionBusy
                                }
                              >
                                Mark out for delivery
                              </button>
                            )}
                          </div>

                          {pendingAction ? (
                            <MP03ConfirmationModal key={request.id + ":" + pendingAction} action={pendingAction} busy={actionBusy} error={modalError} onClose={()=>setPendingAction("")} onConfirm={()=>handleStatusAction(pendingAction)}/>
                          ) : null}
                        </>
                      ) : null}
                    </>
                  )}
                    {request.status ===
                    "READY_FOR_PICKUP" ? (
                      <div className="svx-market-owner-pickup-completion">

                        <button
                          type="button"
                          className="svx-market-owner-action-button is-confirm"
                          onClick={() =>
                            setPendingAction(
                              "COMPLETE_PICKUP",
                            )
                          }
                          disabled={actionBusy}
                        >
                          Complete pickup
                        </button>

                        {pendingAction ===
                        "COMPLETE_PICKUP" ? (
                          <MP03ConfirmationModal key={request.id + ":" + pendingAction} action={pendingAction} busy={actionBusy} error={modalError} onClose={()=>setPendingAction("")} onConfirm={handleCompletePickup} submitDisabled={!completionPaymentMethod || cashBlocked}><div className="svx-mp03-field"><MP03FloatingSelect label="Payment method" value={completionPaymentMethod} options={[{value:'',label:'Select payment method'},{value:'CASH',label:'Cash'},{value:'MOMO',label:'MoMo'},{value:'BANK',label:'Bank'},{value:'OTHER',label:'Other money'}]} onChange={setCompletionPaymentMethod} disabled={actionBusy}/>
                        {cashSelected && <div className="svx-mp03-cash-status" role="status">
                          {cashReady ? <span className="is-ready">Cash drawer open</span> : <>
                            <span>{!cashBranchId ? "Fulfilment location is missing." : cashStatus.isFetching ? "Checking cash drawer…" : cashStatus.isError ? "Unable to verify cash drawer." : "Cash drawer is closed at this location."}</span>
                            <div className="svx-mp03-cash-links"><a href="/app/pos/drawer" target="_blank" rel="noopener noreferrer">Open cash drawer</a><button type="button" disabled={!cashBranchId || cashStatus.isFetching || actionBusy} onClick={()=>cashStatus.refetch()}>Refresh</button></div>
                            <small>Use the order’s fulfilment location, then return here.</small>
                          </>}
                        </div>}
                        </div>

                        <label>
                          <span>
                            Payment reference
                          </span>

                          <input
                            type="text"
                            value={
                              completionPaymentReference
                            }
                            onChange={(event) =>
                              setCompletionPaymentReference(
                                event.target.value,
                              )
                            }
                            placeholder="Optional transaction or payment reference"
                            disabled={actionBusy}
                          />
                        </label>

                        <div className="svx-market-owner-pickup-total">
                          <span>
                            Amount received
                          </span>

                          <strong>
                            {formatMoney(
                              request.total,
                              request.currency,
                            )}
                          </strong>
                        </div></MP03ConfirmationModal>
                        ) : null}
                      </div>
                    ) : null}

                    {request.status ===
                    "OUT_FOR_DELIVERY" ? (
                      <div className="svx-market-owner-pickup-completion">

                        <div className="svx-market-owner-request-actions">
                          <button
                            type="button"
                            className="svx-market-owner-action-button is-confirm"
                            onClick={() =>
                              setPendingAction(
                                "COMPLETE_DELIVERY",
                              )
                            }
                            disabled={actionBusy}
                          >
                            Complete delivery
                          </button>

                          <button
                            type="button"
                            className="svx-market-owner-action-button is-reject"
                            onClick={() =>
                              setPendingAction(
                                "DELIVERY_FAILED",
                              )
                            }
                            disabled={actionBusy}
                          >
                            Delivery not completed
                          </button>
                        </div>

                        {pendingAction ===
                        "COMPLETE_DELIVERY" ? (
                          <MP03ConfirmationModal key={request.id + ":" + pendingAction} action={pendingAction} busy={actionBusy} error={modalError} onClose={()=>setPendingAction("")} onConfirm={handleCompleteDelivery} submitDisabled={!completionPaymentMethod || cashBlocked}><div className="svx-mp03-field"><MP03FloatingSelect label="Payment method" value={completionPaymentMethod} options={[{value:'',label:'Select payment method'},{value:'CASH',label:'Cash'},{value:'MOMO',label:'MoMo'},{value:'BANK',label:'Bank'},{value:'OTHER',label:'Other money'}]} onChange={setCompletionPaymentMethod} disabled={actionBusy}/>
                        {cashSelected && <div className="svx-mp03-cash-status" role="status">
                          {cashReady ? <span className="is-ready">Cash drawer open</span> : <>
                            <span>{!cashBranchId ? "Fulfilment location is missing." : cashStatus.isFetching ? "Checking cash drawer…" : cashStatus.isError ? "Unable to verify cash drawer." : "Cash drawer is closed at this location."}</span>
                            <div className="svx-mp03-cash-links"><a href="/app/pos/drawer" target="_blank" rel="noopener noreferrer">Open cash drawer</a><button type="button" disabled={!cashBranchId || cashStatus.isFetching || actionBusy} onClick={()=>cashStatus.refetch()}>Refresh</button></div>
                            <small>Use the order’s fulfilment location, then return here.</small>
                          </>}
                        </div>}
                            </div>

                            <label>
                              <span>
                                Payment reference
                              </span>

                              <input
                                type="text"
                                value={
                                  completionPaymentReference
                                }
                                onChange={(event) =>
                                  setCompletionPaymentReference(
                                    event.target.value,
                                  )
                                }
                                placeholder="Optional transaction or payment reference"
                                disabled={actionBusy}
                              />
                            </label>

                            <div className="svx-market-owner-pickup-total">
                              <span>
                                Amount received
                              </span>

                              <strong>
                                {formatMoney(
                                  request.total,
                                  request.currency,
                                )}
                              </strong>
                            </div></MP03ConfirmationModal>
                        ) : null}

                        {pendingAction ===
                        "DELIVERY_FAILED" ? (
                          <MP03ConfirmationModal key={request.id + ":" + pendingAction} action={pendingAction} busy={actionBusy} error={modalError} onClose={()=>setPendingAction("")} onConfirm={handleFailedDelivery}><div className="svx-mp03-field"><MP03FloatingSelect label="Delivery failure reason" value={deliveryFailureReason} options={[{value:'CUSTOMER_UNREACHABLE',label:'Customer unreachable'},{value:'CUSTOMER_REFUSED',label:'Customer refused'},{value:'WRONG_ADDRESS',label:'Wrong address'},{value:'DELIVERY_ATTEMPT_FAILED',label:'Delivery attempt failed'},{value:'OTHER',label:'Other reason'}]} onChange={setDeliveryFailureReason} disabled={actionBusy}/>
                            </div>

                            <label>
                              <span>
                                Internal note
                              </span>

                              <textarea
                                value={
                                  deliveryFailureNote
                                }
                                onChange={(event) =>
                                  setDeliveryFailureNote(
                                    event.target.value,
                                  )
                                }
                                placeholder="Optional details for the business"
                                rows={3}
                                maxLength={1000}
                                disabled={actionBusy}
                              />
                            </label></MP03ConfirmationModal>
                        ) : null}
                      </div>
                    ) : null}

                    {request.status ===
                    "DELIVERY_FAILED" ? (
                      <div className="svx-market-owner-completed-sale">
                        <span>
                          Delivery not completed
                        </span>

                        <strong>
                          {readableEnum(
                            request.deliveryFailureReason,
                          )}
                        </strong>

                        {request.deliveryFailureNote ? (
                          <p>
                            {
                              request.deliveryFailureNote
                            }
                          </p>
                        ) : null}
                      </div>
                    ) : null}

                    {request.status ===
                      "COMPLETED" &&
                    request.sale?.id ? (
                      <div className="svx-market-owner-completed-sale">
                        <span className="svx-mp03-completed-label">
                          <CheckCircle2 size={19}/>
                          Order completed
                        </span>

                        <strong>
                          {request.sale
                            .receiptNumber ||
                            request.sale
                              .invoiceNumber ||
                            "Receipt ready"}
                        </strong>

                        <Link
                          className="svx-mp03-receipt-action"
                          to={`/app/pos/sales/${request.sale.id}`}
                        >
                          <Receipt size={17}/>
                          <span>View receipt</span>
                        </Link>
                      </div>
                    ) : null}

                </section>
                )}
</section>

                              </aside>
            </div>
            <div className="svx-mp03-secondary">
              <MarketplaceOwnerDispute key={request.id} request={request} relevantOnly />
              {financialOrderId === request.id && <div className="svx-mp03-fold" key={`finance-${request.id}`}>
                <div className="svx-mp03-finance-close"><button type="button" onClick={()=>setFinancialOrderId(null)}>Close financial records</button></div>
                <section className="svx-market-owner-detail-card svx-mp03-finance svx-web05-finance" aria-label="Marketplace financial overview">
                  <header>

                    <h3>Sales &amp; earnings</h3>
                  </header>
                  <p className="svx-web05-finance-intro" role="status" aria-live="polite">
                    {financialDisplay.recorded
                      ? "Payment recorded successfully. Your earnings are pending settlement."
                      : financialDisplay.verified
                      ? "Verified financial records are available for this order. A posted ledger does not by itself mean the seller has received a transfer."
                      : financialQuery.isPending || financialQuery.isFetching
                        ? "Checking the protected payment records. The order amount alone is not proof of payment."
                        : "Verified financial information has not been released for this order. The order amount does not establish payment, earnings or settlement."}
                  </p>
                  <dl className="svx-web05-finance-grid">
                    <div>
                      <dt>{financialDisplay.recorded ? "Customer payment" : "Order value"}</dt>
                      <dd>{financialDisplay.gross || formatMoney(request.total, request.currency)}</dd>
                      <small>{financialDisplay.recorded
                        ? "Payment recorded"
                        : "Customer order amount, not payment confirmation"}</small>
                    </div>
                    <div>
                      <dt>STORVEX commission</dt>
                      <dd>{financialDisplay.fee || "Not available"}</dd>
                      <small>{financialDisplay.recorded
                        ? "3% of product subtotal"
                        : financialDisplay.verified
                          ? "Verified marketplace fee"
                          : "No verified commission for this order"}</small>
                    </div>
                    <div>
                      <dt>Flutterwave processing fee</dt>
                      <dd>{financialDisplay.processing || "Not available"}</dd>
                      <small>{financialDisplay.recorded
                        ? "Actual verified processing fee"
                        : "Awaiting verified provider fee records"}</small>
                    </div>
                    <div>
                      <dt>Your earnings</dt>
                      <dd>{financialDisplay.payable || "Not available"}</dd>
                      <small>{financialDisplay.recorded
                        ? "Pending seller payable"
                        : financialDisplay.verified
                          ? "Verified seller payable"
                          : "Awaiting verified financial records"}</small>
                    </div>
                    <div>
                      <dt>Transfer status</dt>
                      <dd>{financialDisplay.status}</dd>
                      <small>{financialDisplay.recorded
                        ? "Funds have not been released"
                        : financialDisplay.verified
                          ? `Verified transfer amount: ${financialDisplay.settled}`
                          : "No confirmed settlement information"}</small>
                    </div>
                  </dl>
                  <p className="svx-web05-finance-note">
                    No payment, refund, or transfer can be initiated from this section.
                  </p>
                  <button
                    type="button"
                    style={{ marginTop: 12, padding: "10px 14px", borderRadius: 8, border: "1px solid currentColor", background: "transparent", color: "inherit", cursor: financialQuery.isFetching ? "wait" : "pointer" }}
                    disabled={!request?.id || financialQuery.isFetching}
                    onClick={() => financialQuery.refetch()}
                    aria-label="Refresh verified marketplace financial status"
                  >
                    {financialQuery.isFetching ? "Checking payment records…" : "Refresh payment status"}
                  </button>
                </section>
              </div>}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function mp03Date(value, timezone) {
  if (!value) return "—";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "—";
  let zone = timezone || "Africa/Kigali";
  try { new Intl.DateTimeFormat("en-GB", {timeZone:zone}); } catch { zone="UTC"; }
  const day = new Intl.DateTimeFormat("en-GB", {day:"2-digit",month:"short",year:"numeric",timeZone:zone}).format(date);
  const time = new Intl.DateTimeFormat("en-GB", {hour:"2-digit",minute:"2-digit",hour12:false,timeZone:zone}).format(date);
  return `${day} / ${time}`;
}
function OrderActivity({request}) {
  const labels = {REQUESTED:"Order requested",CONFIRMED:"Order confirmed",PREPARING:"Preparing order",READY_FOR_PICKUP:"Ready for pickup",OUT_FOR_DELIVERY:"Out for delivery",REJECTED:"Order rejected",CANCELLED:"Order cancelled",DELIVERY_FAILED:"Delivery not completed",COMPLETED:"Order completed"};
  const negatives = ["REJECTED","CANCELLED"];
  const valid = value => value && Number.isFinite(new Date(value).getTime());
  const recorded = (Array.isArray(request.timelineEvents) ? request.timelineEvents : []).filter(e=>labels[e.status] && valid(e.occurredAt));
  const known = new Set(recorded.map(e=>e.status));
  const historical = [["submittedAt","REQUESTED"],["confirmedAt","CONFIRMED"],["rejectedAt","REJECTED"],["cancelledAt","CANCELLED"],["deliveryFailedAt","DELIVERY_FAILED"],["completedAt","COMPLETED"]].filter(([field,status])=>!known.has(status) && valid(request[field])).map(([field,status])=>({id:field,status,occurredAt:request[field]}));
  const events = [...recorded,...historical].sort((a,b)=>new Date(b.occurredAt)-new Date(a.occurredAt));
  const unrecorded = ["PREPARING","READY_FOR_PICKUP","OUT_FOR_DELIVERY"].includes(request.status) && !known.has(request.status);
  return <section className="svx-market-owner-detail-card svx-mp03-activity"><header><h3><Clock size={20}/> Order timeline</h3></header><ol>{unrecorded && <li className="is-latest"><span className="svx-mp03-event-icon" aria-hidden="true"><Circle size={21}/></span><strong>{statusLabel(request.status)}</strong><span>Time not recorded</span></li>}{events.map((event,i)=><li key={event.id} className={`${i===0&&!unrecorded?"is-latest":""} ${negatives.includes(event.status)?"is-negative":event.status==="DELIVERY_FAILED"?"is-warning":event.status==="COMPLETED"?"is-completed":"is-recorded"}`}><span className="svx-mp03-event-icon" aria-hidden="true">{negatives.includes(event.status)?<XCircle size={23}/>:event.status==="DELIVERY_FAILED"?<AlertCircle size={23}/>:<CheckCircle2 size={23}/>}</span><strong>{labels[event.status]}</strong><time dateTime={new Date(event.occurredAt).toISOString()}>{mp03Date(event.occurredAt,request.sellerTimezone)}</time></li>)}</ol>{!events.length&&!unrecorded&&<p>No recorded activity available.</p>}</section>;
}

function MP03ItemImage({item}) {
  const [failed,setFailed]=useState("");
  const url=item.productImageSnapshot;
  return url && failed!==url ? <img src={url} alt="" loading="lazy" onError={()=>setFailed(url)}/> : <Package size={24} aria-hidden="true"/>;
}

// Read-only advisory stock preview. The confirm endpoint remains authoritative.
function MP03StockPreview({request, branchId}) {
  const items = Array.isArray(request.items) ? request.items : [];
  const required = new Map();
  let valid = items.length > 0 && Boolean(request.tenantId);
  for (const item of items) {
    const qty = Number(item.quantity);
    if (!item.productId || !Number.isSafeInteger(qty) || qty <= 0) { valid = false; continue; }
    const total = (required.get(item.productId) || 0) + qty;
    if (!Number.isSafeInteger(total)) valid = false;
    required.set(item.productId, total);
  }
  const demand = [...required.entries()];
  const preview = useQuery({
    queryKey: ["mp03-stock-preview", request.tenantId, request.id, branchId, demand],
    enabled: Boolean(branchId && valid),
    queryFn: async () => {
      const results = await Promise.all(demand.map(async ([id, qty]) => {
        const p = await getProductById(id, {branchId});
        if (p?.id !== id || p?.branchId !== branchId || p?.branchScope?.mode !== "SINGLE_BRANCH" || p?.branchScope?.branchId !== branchId || typeof p.isActive !== "boolean" || p.branchStockQty == null || p.branchReservedQty == null) throw new Error("Unverified inventory scope");
        const onHand = Number(p.branchStockQty), reserved = Number(p.branchReservedQty);
        if (!Number.isSafeInteger(onHand) || !Number.isSafeInteger(reserved) || onHand < 0 || reserved < 0 || reserved > onHand) throw new Error("Unverified inventory quantity");
        return {available: p.isActive && onHand - reserved >= qty};
      }));
      return results.every(r => r.available);
    },
    staleTime: 0, gcTime: 0, retry: false, refetchOnWindowFocus: true,
    refetchInterval: 30000,
  });
  if (!branchId) return <p className="svx-mp03-stock-preview">Choose a fulfilment location to check stock.</p>;
  const waiting = valid && (preview.isPending || preview.isFetching);
  const known = valid && !waiting && !preview.isError && typeof preview.data === "boolean";
  return <div className={`svx-mp03-stock-preview ${known ? (preview.data ? "is-available" : "is-short") : ""}`} role="status">
    {known ? (preview.data ? <CheckCircle2 size={19}/> : <XCircle size={19}/>) : null}
    <span>{waiting ? "Checking available stock…" : known ? (preview.data ? "All ordered items are available" : "Some ordered items are unavailable at this location") : "Stock check unavailable. Stock is validated on confirmation."}</span>
    {valid && !waiting && <button type="button" aria-label="Refresh stock availability" title="Refresh stock availability" onClick={() => preview.refetch()}><RefreshCw size={17}/></button>}
  </div>;
}


function MP03ConfirmationModal({
  action,
  busy,
  requestNumber,
  fulfilment,
  onClose,
  onConfirm,
  children,
  error,
  submitDisabled = false
}) {
  const dialogRef=useMP03ModalRef(null);
  const backRef=useMP03ModalRef(null);
  const submitting=useMP03ModalRef(false);
  const messages={
    REOPEN:["Reopen order?","Stock and financial eligibility are checked before reopening. Stock is reserved only when you confirm again.","Reopen order"],
    CONFIRM:["Confirm order?","Stock will be reserved at the selected fulfilment location. No sale or payment will be created.","Confirm order"],
    REJECT:["Reject order?","This order will be closed without reserving stock.","Reject order"],
    CANCEL:["Cancel order?","Reserved stock will be released. No sale or payment will be created.","Cancel order"],
    READY_FOR_PICKUP:["Ready for pickup?","The order status will change to ready for pickup. Reserved stock remains protected.","Mark ready"],
    OUT_FOR_DELIVERY:["Dispatch order?","The order status will change to out for delivery. Reserved stock remains protected.","Dispatch order"],
    COMPLETE_PICKUP:["Complete pickup?","Only continue after handover and payment. This records the sale, receipt and stock movement.","Complete pickup"],
    COMPLETE_DELIVERY:["Complete delivery?","Only continue after delivery and payment. This records the sale, receipt and stock movement.","Complete delivery"],
    DELIVERY_FAILED:["Close failed delivery?","Reserved stock will be released. No sale or payment will be created.","Release stock and close"]
  };
  const [title,description,label]=messages[action]||["Update order?","Confirm this order action.","Confirm"];
  const rejecting=["REJECT","CANCEL","DELIVERY_FAILED"].includes(action);

  useEffect(()=>{
    const dialog=dialogRef.current;
    const previousFocus=document.activeElement;

    if(!dialog) return;

    if(!dialog.open) dialog.showModal();

    backRef.current?.focus();

    return ()=>{
      if(dialog.open) dialog.close();

      if(previousFocus?.isConnected){
        previousFocus.focus();
      }
    };
  },[]);

  function close(){
    if(!busy && !submitting.current){
      onClose();
    }
  }

  async function submit(){
    if(busy || submitDisabled || submitting.current) return;

    submitting.current=true;

    try{
      await onConfirm();
    }finally{
      submitting.current=false;
    }
  }

  return (
    <dialog
      ref={dialogRef}
      className={`svx-mp03-confirmation-dialog${action==="REOPEN"?" svx-mp03-recovery-drawer":""}`}
      aria-labelledby="svx-mp03-confirmation-title"
      aria-describedby="svx-mp03-confirmation-description"
      aria-busy={busy}
      onCancel={event=>{
        event.preventDefault();
        close();
      }}
    >
      <div className="svx-mp03-modal-content">

        <div className="svx-mp03-modal-top">
          <div className="svx-mp03-modal-icon">
            {rejecting
              ? <XCircle size={24}/>
              : <ClipboardList size={24}/>}
          </div>

          <button
            type="button"
            className="svx-mp03-modal-close"
            aria-label="Close confirmation"
            onClick={close}
            disabled={busy}
          >
            <span aria-hidden="true">×</span>
          </button>
        </div>

        <h2 id="svx-mp03-confirmation-title">
          {title}
        </h2>

        <p id="svx-mp03-confirmation-description">
          {description}
        </p>

        {children && <div className="svx-mp03-workflow-fields">{children}</div>}
        {error && <p role="alert" className="svx-mp03-workflow-error">{error}</p>}
        <div className="svx-mp03-modal-buttons">
          <button
            ref={backRef}
            type="button"
            onClick={close}
            disabled={busy}
          >
            Go back
          </button>

          <button
            type="button"
            className="svx-mp03-modal-primary"
            onClick={submit}
            disabled={busy || submitDisabled}
          >
            {busy?"Saving...":label}
          </button>
        </div>

      </div>
    </dialog>
  );
}


// MP03.F: native top-layer popover; never participates in dialog layout.
function MP03FloatingSelect({label,value,options,onChange,disabled}) {
  const trigger=useMP03ModalRef(null);
  const menu=useMP03ModalRef(null);
  const [open,setOpen]=useState(false);
  const menuId=useId();
  const choices=options.filter(item=>item.value!=="");
  function position(){
    const r=trigger.current?.getBoundingClientRect();
    const el=menu.current;
    if(!r || !el) return;
    const vh=window.innerHeight, vw=window.innerWidth;
    const desired=Math.min(240,choices.length*42+12);
    const below=vh-r.bottom-12, above=r.top-12;
    const up=below<desired && above>below;
    const height=Math.max(30,Math.min(desired,up?above:below));
    const width=Math.min(r.width,vw-24);
    Object.assign(el.style,{left:`${Math.max(12,Math.min(r.left,vw-width-12))}px`,width:`${width}px`,maxHeight:`${height}px`,top:`${up?Math.max(8,r.top-height-6):r.bottom+6}px`});
  }
  function close(){if(menu.current?.matches(":popover-open")) menu.current.hidePopover();}
  function toggle(){
    if(disabled) return;
    if(menu.current.matches(":popover-open")){close();return;}
    position();menu.current.showPopover();
    const selected=menu.current.querySelector('[aria-selected="true"]') || menu.current.querySelector('[role="option"]');
    selected?.focus({preventScroll:true});
  }
  useEffect(()=>{
    const el=menu.current;if(!el)return;
    const change=()=>setOpen(el.matches(":popover-open"));
    el.addEventListener("toggle",change);
    return ()=>el.removeEventListener("toggle",change);
  },[]);
  useEffect(()=>{
    if(!open)return;
    window.addEventListener("resize",position);
    window.addEventListener("scroll",position,true);
    return ()=>{window.removeEventListener("resize",position);window.removeEventListener("scroll",position,true);};
  },[open,choices.length]);
  useEffect(()=>{if(disabled)close();},[disabled]);
  function keys(e){
    const buttons=[...menu.current.querySelectorAll('[role="option"]')];
    const i=buttons.indexOf(document.activeElement);
    if(e.key==="Escape"){e.preventDefault();e.stopPropagation();close();trigger.current?.focus();return;}
    if(e.key==="Tab"){close();trigger.current?.focus();return;}
    const next=e.key==="ArrowDown"?(i+1)%buttons.length:e.key==="ArrowUp"?(i-1+buttons.length)%buttons.length:e.key==="Home"?0:e.key==="End"?buttons.length-1:null;
    if(next!==null){e.preventDefault();buttons[next]?.focus({preventScroll:true});buttons[next]?.scrollIntoView({block:"nearest"});}
  }
  return <div className="svx-mp03-floating-select">
    <span>{label}</span>
    <button ref={trigger} type="button" className="svx-mp03-floating-trigger" aria-label={`${label}: ${options.find(x=>x.value===value)?.label || "Select"}`} aria-haspopup="listbox" aria-expanded={open} aria-controls={menuId} popoverTarget={menuId} disabled={disabled} onClick={e=>{e.preventDefault();toggle();}} onKeyDown={e=>{if(!open && ["ArrowDown","ArrowUp"].includes(e.key)){e.preventDefault();toggle();}}}>
      <span>{options.find(x=>x.value===value)?.label || "Select"}</span><svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="m6 9 6 6 6-6"/></svg>
    </button>
    <div ref={menu} id={menuId} popover="auto" role="listbox" aria-label={label} className="svx-mp03-floating-menu" onKeyDown={keys}>
      {choices.map(item=><button key={item.value} type="button" role="option" aria-selected={value===item.value} disabled={disabled} onClick={()=>{onChange(item.value);close();trigger.current?.focus({preventScroll:true});}}>{item.label}{value===item.value && <span aria-hidden="true">✓</span>}</button>)}
    </div>
  </div>;
}
