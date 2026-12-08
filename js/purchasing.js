
import { supabase } from "./supabaseClient.js";
import { protectPage, hasPermission, applyPermissions } from "./permissions.js";
let purchasingProfile = null;
const allowed = permission => hasPermission(purchasingProfile, permission);
const profileReady = protectPage("purchasing").then(profile => {
    purchasingProfile = profile;
    if (profile) {
        applyPermissions(profile);
        document.querySelector("main.main-content")?.style.removeProperty("visibility");
    }
    return profile;
}).catch(error => { console.error("Purchasing access verification failed", error); return null; });
function requireAction(permission) {
    if (allowed(permission)) return true;
    showOrderedMessage("Access denied", "You do not have permission to perform this action.");
    return false;
}

/* ==========================================
   PITAKE ERP - PURCHASING MANAGEMENT
   Purchase Requests + Purchase Orders
   Supabase RPC Integration
========================================== */

const $ = (id) => document.getElementById(id);

let purchaseRequestRecords = [];
let allocatedByRequisitionItem = new Map();

let purchaseOrders = [];
let purchaseOrderRequisitions = [];
let purchaseOrderRestockVersion = 0;
let suppliers = [];
let items = [];
let orderItems = [];
let users = [];

let selectedRequisition = null;
let selectedRequisitionItem = null;
let isSubmittingPurchase = false;

/* ==========================================
   UTILITIES
========================================== */

function escapeHTML(value) {
    return String(value ?? "").replace(
        /[&<>"']/g,
        (char) => ({
            "&": "&amp;",
            "<": "&lt;",
            ">": "&gt;",
            '"': "&quot;",
            "'": "&#39;"
        })[char]
    );
}

function formatPeso(value) {
    return `₱${Number(value ?? 0).toLocaleString(
        "en-PH",
        {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2
        }
    )}`;
}

function formatDate(value) {
    if (!value) return "N/A";

    const date = new Date(value);

    if (Number.isNaN(date.getTime())) {
        return "N/A";
    }

    return date.toLocaleDateString("en-PH", {
        year: "numeric",
        month: "short",
        day: "numeric"
    });
}

function setText(id, value) {
    const element = $(id);

    if (element) {
        element.textContent = value;
    }
}

let reservationByItem = new Map();
let requestsReady = false;
function requestQuantities(entry) {
    const key = String(entry?.requisition_item_id);
    const a = allocatedByRequisitionItem.get(key) ?? {allocated:0, fulfilled:0, invalid:false};
    const r = reservationByItem.get(key) ?? {reserved:0, invalid:false};
    const approved = Number(entry?.approved_quantity);
    const available = Number(entry?.available_quantity);
    const shortage = Number(entry?.shortage_quantity);
    const outstanding = a.allocated - a.fulfilled;
    const remaining = shortage - outstanding;
    const invalid = !requestsReady || !entry || entry.requires_reconciliation !== false ||
        [entry?.approved_quantity,entry?.available_quantity,entry?.shortage_quantity].some(v => v == null) ||
        ![approved,available,shortage,r.reserved,a.allocated,a.fulfilled].every(v => Number.isSafeInteger(v) && v >= 0) ||
        approved <= 0 || approved !== available + shortage || available !== r.reserved ||
        outstanding < 0 || remaining < 0 || a.invalid || r.invalid;
    return {approved, reserved:r.reserved, shortage, allocated:a.allocated, fulfilled:a.fulfilled, outstanding, remaining, invalid};
}
function remainingShortage(entry) { return requestQuantities(entry).remaining; }
function getRequestItemStatus(request, entry) {
    if (request.status === "Fulfilled") return "Fulfilled";
    if (request.status !== "Approved") return "Not Active";
    const q = requestQuantities(entry);
    if (q.invalid) return "Needs Verification";
    if (q.shortage === 0) return "No Shortage";
    if (q.outstanding === 0) return "Needs Purchasing";
    return q.remaining === 0 ? "Fully Allocated" : "Partially Allocated";
}

/* ==========================================
   RENDER PURCHASE REQUESTS
========================================== */

let viewedRequestId = null;
function requestSummary(request) {
    const entries = request.requisition_items ?? [];
    const statuses = entries.map(e => getRequestItemStatus(request,e));
    const status = request.status === "Fulfilled" ? "Fulfilled" : !entries.length || statuses.includes("Needs Verification") ? "Needs Verification" : statuses.includes("Needs Purchasing") ? "Needs Purchasing" : statuses.includes("Partially Allocated") ? "Partially Allocated" : statuses.includes("Fully Allocated") ? "Fully Allocated" : "No Shortage";
    return {entries,status,shortages:entries.filter(e => request.status === "Approved" && Number(e.shortage_quantity)>0).length};
}
function requestBadge(status) {
    const cls = status === "Needs Verification" ? "cancelled" : ["No Shortage","Fully Allocated","Fulfilled"].includes(status) ? "approved" : "pending";
    return `<span class="po-status po-status-${cls}">${escapeHTML(status)}</span>`;
}
function renderPurchaseRequests() {
    const search = ($("purchaseRequestSearch").value ?? "").trim().toLowerCase();
    const filter = $("purchaseRequestStatusFilter").value;
    const rows = purchaseRequestRecords.filter(r => {
        const s = requestSummary(r);
        return (!filter || s.status === filter || s.entries.some(e => getRequestItemStatus(r,e) === filter)) && [r.requisition_number,r.purpose,...s.entries.map(e=>e.item_name)].join(" ").toLowerCase().includes(search);
    });
    $("purchaseRequestsBody").innerHTML = rows.map(r => {
        const s = requestSummary(r);
        return `<tr><td>${escapeHTML(r.requisition_number)}</td><td>${escapeHTML(formatDate(r.request_date))}</td><td>${escapeHTML(r.purpose ?? "—")}</td><td>${s.entries.length}</td><td>${s.shortages}</td><td>${requestBadge(s.status)}</td><td><button type="button" class="request-eye" data-request-id="${escapeHTML(r.requisition_id)}" aria-label="View requisition details" title="View requisition details"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/></svg></button></td></tr>`;
    }).join("") || '<tr><td colspan="7" class="empty-message">No matching purchase requests found.</td></tr>';
    setText("purchaseRequestCount",`Showing ${rows.length} requisition(s)`);
}
function showRequestDetails(id) {
    const r = purchaseRequestRecords.find(r=>String(r.requisition_id)===String(id));
    if (!r) return;
    viewedRequestId = String(id);
    setText("requestDetailsNumber",`${r.requisition_number} · ${formatDate(r.request_date)}`);
    setText("requestDetailsPurpose",r.purpose ?? "—");
    const s = requestSummary(r);
    $("requestDetailsItems").innerHTML = `<div class="request-summary">${s.entries.length} products · ${s.shortages} shortage items · ${requestBadge(s.status)}</div>` + s.entries.map(e=>{
        const q=requestQuantities(e), status=getRequestItemStatus(r,e);
        const metrics=[["Requested",e.requested_quantity],["Approved",e.approved_quantity],["Reserved",q.reserved],["Actual shortage",q.shortage],["Allocated",q.allocated],["Fulfilled",q.fulfilled],["Outstanding",q.outstanding],["To purchase",q.remaining]];
        const canCreate=allowed("purchasing.create") && r.status==="Approved" && !q.invalid && q.remaining>0;
        return `<article class="request-product"><header><strong>${escapeHTML(e.item_name)}</strong>${requestBadge(status)}</header><div class="request-metrics">${metrics.map(([label,v],i)=>`<div class="request-metric"><span>${label}</span><strong>${escapeHTML(i>1 && (r.status!=="Approved" || q.invalid || !Number.isFinite(v)) ? "—" : v ?? "—")}</strong></div>`).join("")}</div>${canCreate?`<footer><button type="button" class="view-order-btn create-po-from-request" data-requisition-id="${escapeHTML(r.requisition_id)}" data-requisition-item-id="${escapeHTML(e.requisition_item_id)}">Create PO</button></footer>`:""}</article>`;
    }).join("");
    $("requestDetailsModal").hidden=false;
    $("closeRequestDetails").focus();
}
function closeRequestDetails() { $("requestDetailsModal").hidden=true; viewedRequestId=null; }

/* ==========================================
   LOAD PURCHASE REQUESTS
========================================== */

async function loadPurchaseRequests() {
    requestsReady = false;
    const tableBody = $("purchaseRequestsBody");

    if (tableBody) {
        tableBody.innerHTML = `
            <tr>
                <td colspan="7" class="empty-message">
                    Loading requisitions from Supabase...
                </td>
            </tr>
        `;
    }

    try {
        const {
            data: requisitions,
            error: requisitionError
        } = await supabase
            .from("requisitions")
            .select(`
                requisition_id,
                requisition_number,
                request_date,
                purpose,
                status,
                supplier_id,
                requisition_items (
                    requisition_item_id,
                    item_id,
                    requested_quantity,
                    approved_quantity,
                    available_quantity,
                    shortage_quantity,
                    requires_reconciliation,
                    estimated_unit_cost
                )
            `)
            .in("status", ["Approved", "Fulfilled"])
            .order("request_date", {
                ascending: false
            });

        if (requisitionError) {
            throw requisitionError;
        }

        const {
            data: inventoryItems,
            error: itemsError
        } = await supabase
            .from("items")
            .select("item_id, item_name");

        if (itemsError) {
            throw itemsError;
        }

        const itemNames = new Map(
            (inventoryItems ?? []).map((item) => [
                String(item.item_id),
                item.item_name
            ])
        );

        purchaseRequestRecords = (
            requisitions ?? []
        ).map((request) => ({
            ...request,

            requisition_items: (
                request.requisition_items ?? []
            ).map((entry) => ({
                ...entry,

                item_name:
                    itemNames.get(String(entry.item_id)) ??
                    `Item #${entry.item_id}`
            }))
        }));

        // Fetch paginated related rows; never silently truncate at the API row limit.
        async function allRows(build) {
            const rows = [];
            for (let offset = 0; ; offset += 500) {
                const {data,error} = await build().range(offset,offset+499);
                if (error) throw error;
                rows.push(...(data ?? []));
                if (!data || data.length < 500) return rows;
            }
        }
        const [allocations,reservations] = await Promise.all([
            allRows(() => supabase.from("purchase_order_requisition_items")
                .select("allocation_id,requisition_item_id,quantity_allocated,quantity_fulfilled,purchase_order_items!inner(purchase_orders!inner(purchase_status,approval_status))")
                .eq("allocation_status","Active").order("allocation_id")),
            allRows(() => supabase.from("stock_reservations")
                .select("reservation_id,requisition_item_id,item_id,reserved_quantity")
                .eq("reservation_status","Active").order("reservation_id"))
        ]);
        const entries = new Map(purchaseRequestRecords.flatMap(r => r.requisition_items.map(e => [String(e.requisition_item_id),e])));
        allocatedByRequisitionItem = new Map();
        reservationByItem = new Map();
        for (const row of allocations) {
            const po = row.purchase_order_items?.purchase_orders;
            if (po?.purchase_status === "Cancelled" || po?.approval_status === "Rejected") continue;
            const key = String(row.requisition_item_id);
            const a = allocatedByRequisitionItem.get(key) ?? {allocated:0,fulfilled:0,invalid:false};
            const n = Number(row.quantity_allocated), f = Number(row.quantity_fulfilled);
            a.invalid ||= !po || row.quantity_fulfilled == null || !Number.isSafeInteger(n) || !Number.isSafeInteger(f) || n <= 0 || f < 0 || f > n;
            a.allocated += n; a.fulfilled += f;
            allocatedByRequisitionItem.set(key,a);
        }
        for (const row of reservations) {
            const key = String(row.requisition_item_id);
            const r = reservationByItem.get(key) ?? {reserved:0,invalid:false};
            const n = Number(row.reserved_quantity);
            r.invalid ||= !Number.isSafeInteger(n) || n <= 0 || String(entries.get(key)?.item_id) !== String(row.item_id);
            r.reserved += n;
            reservationByItem.set(key,r);
        }
        requestsReady = true;
        renderPurchaseRequests();



    } catch (error) {
        purchaseRequestRecords = [];
        requestsReady = false;
        setText("purchaseRequestCount", "Purchase requests unavailable");
        console.error(
            "Purchase requests loading error:",
            error
        );

        if (tableBody) {
            tableBody.innerHTML = `
                <tr>
                    <td colspan="7" class="empty-message">
                        Unable to load requisitions.
                        Check the browser Console.
                    </td>
                </tr>
            `;
        }
    }
}

/* ==========================================
   PURCHASE ORDER DATA HELPERS
========================================== */

function getSupplierName(supplierId) {
    return suppliers.find(
        (supplier) =>
            String(supplier.supplier_id) ===
            String(supplierId)
    )?.supplier_name ?? "Unknown Supplier";
}

function getItemNames(poId) {
    const matchingItems = orderItems.filter(
        (entry) =>
            String(entry.po_id) === String(poId)
    );

    if (!matchingItems.length) {
        return "No items";
    }

    return matchingItems.map((entry) => {
        const item = items.find(
            (record) =>
                String(record.item_id) ===
                String(entry.item_id)
        );

        return item?.item_name ?? "Unknown Item";
    }).join(", ");
}

function getCreatorName(userId) {
    const user = users.find(
        (entry) => entry.id === userId
    );

    if (!user) {
        return "Unknown User";
    }

    return [
        user.first_name,
        user.last_name
    ].filter(Boolean).join(" ") || "Unknown User";
}

/* ==========================================
   DASHBOARD STATISTICS
========================================== */

function updateStats() {
    setText(
        "totalOrders",
        purchaseOrders.length
    );

setText("pendingOrders", purchaseOrders.filter(order => order.purchase_status === "Pending").length);

setText("awaitingDelivery", purchaseOrders.filter(order =>
    ["Ordered", "Partially Received"].includes(order.purchase_status)
).length);

    setText(
        "receivedOrders",
        purchaseOrders.filter(
            (order) =>
                order.purchase_status === "Fully Received"
        ).length
    );
}

/* ==========================================
   RENDER PURCHASE ORDERS
========================================== */


function renderPurchaseOrders() {
    const tableBody = $("purchaseOrdersBody");
    const count = $("purchaseCount");

    if (!tableBody) return;

    const search = (
        $("purchaseSearch")?.value ?? ""
    ).trim().toLowerCase();

    const selectedStatus =
        $("statusFilter")?.value ?? "";

    const selectedSupplier =
        $("supplierFilter")?.value ?? "";

    const selectedDate =
        $("dateFilter")?.value ?? "";

    const filtered = purchaseOrders.filter((order) => {
        const supplierName =
            getSupplierName(order.supplier_id);

        const itemNames =
            getItemNames(order.po_id);

        const searchable = [
            order.po_number,
            supplierName,
            itemNames
        ].join(" ").toLowerCase();

        const matchesSearch =
            searchable.includes(search);

        const matchesStatus =
            !selectedStatus ||
            order.approval_status === selectedStatus ||
            order.purchase_status === selectedStatus;

        const matchesSupplier =
            !selectedSupplier ||
            String(order.supplier_id) === selectedSupplier;

        const matchesDate =
            !selectedDate ||
            order.purchase_date === selectedDate;

        return (
            matchesSearch &&
            matchesStatus &&
            matchesSupplier &&
            matchesDate
        );
    });

    if (!filtered.length) {
        tableBody.innerHTML = `
            <tr>
                <td colspan="9" class="empty-message">
                    No matching purchase orders found.
                </td>
            </tr>
        `;
    } else {
        tableBody.innerHTML = filtered.map((order) => {
            const approvalStatus =
                order.approval_status || "Pending";

            const purchaseStatus =
                order.purchase_status || "Pending";

            const approvalClass = approvalStatus
                .toLowerCase()
                .replace(/\s+/g, "-");

            const purchaseClass = purchaseStatus
                .toLowerCase()
                .replace(/\s+/g, "-");

            return `
                <tr>
                    <td>
                        ${escapeHTML(order.po_number)}
                    </td>

                    <td>
                        ${escapeHTML(
                            getSupplierName(order.supplier_id)
                        )}
                    </td>

                    <td>
                        ${escapeHTML(order.purchase_date)}
                    </td>

                    <td>
                        ${escapeHTML(
                            getItemNames(order.po_id)
                        )}
                    </td>

                    <td>
                        ${formatPeso(order.total_amount)}
                    </td>

                    <td>
                        ${escapeHTML(
                            getCreatorName(order.created_by)
                        )}
                    </td>

                    <td>
                        <span class="po-status po-status-${approvalClass}">
                            ${escapeHTML(approvalStatus)}
                        </span>
                    </td>

                    <td>
                        <span class="po-status po-status-${purchaseClass}">
                            ${escapeHTML(purchaseStatus)}
                        </span>
                    </td>

                    <td>
                        <button
                            type="button"
                            class="view-order-btn"
                            data-order-id="${escapeHTML(
                                order.po_id
                            )}"
                        >
                            View
                        </button>
                    </td>
                </tr>
            `;
        }).join("");
    }

    if (count) {
        count.textContent =
            `Showing ${filtered.length} of ` +
            `${purchaseOrders.length} purchase orders`;
    }

    updateStats();
}


/* ==========================================
   SUPPLIER OPTIONS
========================================== */

function populateSuppliers() {
    const supplierFilter = $("supplierFilter");
    const supplierSelect = $("purchaseSupplier");

    const activeSuppliers = suppliers.filter(
        (supplier) => supplier.status === "Active"
    );

    if (supplierFilter) {
        supplierFilter.innerHTML =
            '<option value="">All Suppliers</option>';

        suppliers.forEach((supplier) => {
            const option =
                document.createElement("option");

            option.value = supplier.supplier_id;
            option.textContent = supplier.supplier_name;

            supplierFilter.appendChild(option);
        });
    }


}

/* ==========================================
   ITEM OPTIONS
========================================== */

function populateItems() {
    const itemSelect = $("purchaseItem");

    if (!itemSelect) return;

    itemSelect.innerHTML =
        '<option value="">Select an item</option>';

    items.filter(
        (item) => item.is_active === true
    ).forEach((item) => {
        const option =
            document.createElement("option");

        option.value = item.item_id;
        option.textContent = item.item_name;

        itemSelect.appendChild(option);
    });
}

/* ==========================================
   LOAD PURCHASE ORDERS
========================================== */

async function loadPurchasingData() {
    const tableBody = $("purchaseOrdersBody");

    if (tableBody) {
        tableBody.innerHTML = `
            <tr>
                <td colspan="8" class="empty-message">
                    Loading purchase orders...
                </td>
            </tr>
        `;
    }

    try {
        const results = await Promise.all([
            supabase
                .from("purchase_orders")
                .select("*")
                .order("purchase_date", {
                    ascending: false
                }),

            supabase
                .from("suppliers")
                .select("*"),

            supabase
                .from("items")
                .select(
                    "item_id, item_name, is_active"
                ),

            supabase
                .from("purchase_order_items")
                .select("*"),

            supabase
    .from("users")
    .select(
        "id, first_name, last_name"
    ),

supabase
    .from("purchase_order_requisition_items")
    .select(`
        po_item_id,
        requisition_item_id,
        quantity_allocated,
        quantity_fulfilled,
        allocation_status,
        purchase_order_items!inner (
            po_id
        ),
        requisition_items!inner (
            requisitions!inner (
                requisition_number
            )
        )
    `)
        ]);

       const names = [
    "purchase_orders",
    "suppliers",
    "items",
    "purchase_order_items",
    "users",
    "purchase_order_requisition_items"
];

        const errors = results
            .map((result, index) => ({
                table: names[index],
                error: result.error
            }))
            .filter((entry) => entry.error);

        if (errors.length) {
            errors.forEach(({ table, error }) => {
                console.error(`${table} error:`, error);
            });

            throw new Error(
                "Unable to load purchasing data."
            );
        }

[
    purchaseOrders,
    suppliers,
    items,
    orderItems,
    users,
    purchaseOrderRequisitions
] = results.map(
    (result) => result.data ?? []
);

        populateSuppliers();
        renderSuppliers();
        populateItems();
        renderPurchaseOrders();

        console.log(
            "Purchasing data loaded:",
            purchaseOrders.length,
            "orders"
        );

    } catch (error) {
        console.error(
            "Purchasing loading error:",
            error
        );

        if (tableBody) {
            tableBody.innerHTML = `
                <tr>
                    <td colspan="8" class="empty-message">
                        Unable to load purchasing data.
                        Check the browser Console.
                    </td>
                </tr>
            `;
        }
    }
}

/* ==========================================
   PURCHASE ORDER DETAILS
========================================== */


// Supplier email status: read-only queries; retry is authorized by the database RPC.
let emailViewVersion = 0;
let emailViewOrder = null;
let retryEmailId = null;
let retryEmailBusy = false;
const retryableEmailErrors = new Set(["SMTP_CONNECTION_FAILED", "SMTP_CONFIGURATION_ERROR", "SMTP_AUTHENTICATION_FAILED", "SMTP_RECIPIENT_REJECTED", "SMTP_MESSAGE_REJECTED", "WORKER_INTERRUPTED", "EMAIL_PROCESSING_FAILED"]);
function emailField(parent, label, value) {
    const field = document.createElement("div");
    const title = document.createElement("span");
    const detail = document.createElement("strong");
    title.textContent = label;
    detail.textContent = value ?? "—";
    field.append(title, detail);
    parent.append(field);
}
async function loadPoEmail(order) {
    const version = ++emailViewVersion;
    emailViewOrder = order;
    retryEmailId = null;
    const records = $("poEmailRecords"), retry = $("retryPoEmailBtn"), refresh = $("refreshPoEmailBtn");
    retry.hidden = true;
    refresh.disabled = true;
    records.replaceChildren();
    setText("poEmailStatus", "Loading…");
    setText("poEmailFeedback", "");
    try {
        const {data, error} = await supabase.from("purchase_order_emails")
            .select("email_id,recipient_email,email_status,attempt_count,max_attempts,is_test_mode,last_error,sent_at,delivered_at,provider_message_id")
            .eq("po_id", order.po_id).order("email_id", {ascending:false});
        if (error) throw error;
        const rows = data || [];
        let attempts = [];
        if (rows.length) {
            const result = await supabase.from("purchase_order_email_attempts").select("email_id,attempt_status").in("email_id", rows.map(row => row.email_id));
            if (result.error) throw result.error;
            attempts = result.data || [];
        }
        if (version !== emailViewVersion) return;
        setText("poEmailStatus", rows.length ? rows[0].email_status : "Not queued");
        if (!rows.length) setText("poEmailFeedback", "No supplier email record exists for this order.");
        for (const row of rows) {
            const card = document.createElement("div");
            card.className = "po-email-record";
            const blocked = attempts.some(a => String(a.email_id) === String(row.email_id) && ["Unknown", "Processing", "Sent"].includes(a.attempt_status));
            emailField(card, "Mode / Status", `${row.is_test_mode ? "Test" : "Production"} · ${row.email_status}`);
            emailField(card, "Recipient", row.recipient_email || "Not available");
            emailField(card, "Attempts", `${row.attempt_count} / ${row.max_attempts}`);
            emailField(card, "Sent", row.sent_at ? new Date(row.sent_at).toLocaleString("en-PH", {timeZone:"Asia/Manila"}) : "Not recorded");
            if (row.last_error) emailField(card, "Failure reason", row.last_error.replaceAll("_", " "));
            if (row.email_status === "Sent") emailField(card, "Delivery", "Accepted by email provider; inbox delivery not confirmed.");
            if (row.email_status === "Failed" && blocked) emailField(card, "Retry", "Previous attempt requires verification.");
            records.append(card);
            if (rows.length === 1 && allowed("purchasing.order") && order.approval_status === "Approved" && order.purchase_status === "Ordered" && row.email_status === "Failed" && row.is_test_mode === true && row.recipient_email?.trim().toLowerCase() === "pthereseann@gmail.com" && Number(row.attempt_count) < Number(row.max_attempts) && !row.provider_message_id && !row.sent_at && !row.delivered_at && !blocked && retryableEmailErrors.has(row.last_error)) {
                retryEmailId = row.email_id;
                retry.hidden = false;
            }
        }
    } catch (error) {
        if (version !== emailViewVersion) return;
        console.error("Email status unavailable", error);
        setText("poEmailStatus", "Unavailable");
        setText("poEmailFeedback", "Unable to load email status. Refresh to try again.");
    } finally {
        if (version === emailViewVersion) refresh.disabled = false;
    }
}
$("refreshPoEmailBtn")?.addEventListener("click", () => { if (emailViewOrder && !retryEmailBusy) void loadPoEmail(emailViewOrder); });
$("retryPoEmailBtn")?.addEventListener("click", async () => {
    if (retryEmailBusy || retryEmailId == null || !requireAction("purchasing.order")) return;
    const order = emailViewOrder, id = retryEmailId, version = emailViewVersion;
    const button = $("retryPoEmailBtn");
    retryEmailBusy = true;
    button.disabled = true;
    button.textContent = "Queuing…";
    try {
        const {data,error} = await supabase.rpc("retry_purchase_order_email", {p_email_id:id});
        if (error) throw error;
        if (data?.success !== true) throw new Error("Retry was not confirmed.");
        if (version === emailViewVersion) {
            await loadPoEmail(order);
            if (emailViewOrder === order) setText("poEmailFeedback", "Retry queued. Refresh status to check the worker result.");
        }
    } catch (error) {
        if (version === emailViewVersion) setText("poEmailFeedback", error?.message || "Unable to queue retry.");
    } finally {
        retryEmailBusy = false;
        button.disabled = false;
        button.textContent = "Retry Email";
    }
});

function showOrderDetails(poId) {
    const order = purchaseOrders.find(
        (entry) =>
            String(entry.po_id) === String(poId)
    );

    const viewModal = $("viewPurchaseModal");
    const viewItems = $("viewItems");

    if (!order || !viewModal) return;

    setText(
        "viewPoNumber",
        order.po_number ?? "N/A"
    );

    setText(
        "viewPurchaseDate",
        order.purchase_date
            ? formatDate(
                `${order.purchase_date}T00:00:00`
            )
            : "N/A"
    );

    setText(
        "viewSupplier",
        getSupplierName(order.supplier_id)
    );

    setText(
        "viewTotalAmount",
        formatPeso(order.total_amount)
    );

    setText(
        "viewRequestedBy",
        getCreatorName(order.created_by)
    );
    const linkedRequisitions = purchaseOrderRequisitions
    .filter((entry) =>
        String(entry.purchase_order_items?.po_id) ===
        String(order.po_id)
    )
    .map((entry) =>
        entry.requisition_items?.requisitions?.requisition_number
    )
    .filter(Boolean);

const uniqueRequisitions = [...new Set(linkedRequisitions)];

setText(
    "viewSourceRequisition",
    uniqueRequisitions.length
        ? uniqueRequisitions.join(", ")
        : "No linked requisition"
);

    setText(
        "viewApprovalStatus",
        order.approval_status ?? "N/A"
    );

    setText(
        "viewPurchaseStatus",
        order.purchase_status ?? "N/A"
    );
// Show Mark as Ordered only for approved, pending POs
const markAsOrderedBtn = $("markAsOrderedBtn");

if (markAsOrderedBtn) {
    const canMarkAsOrdered =
        allowed("purchasing.order") &&
        order.approval_status === "Approved" &&
        order.purchase_status === "Pending";

    markAsOrderedBtn.hidden = !canMarkAsOrdered;
    markAsOrderedBtn.dataset.orderId = String(order.po_id);
}
    const badge = $("viewStatusBadge");

    if (badge) {
        const status =
            order.purchase_status || "Pending";

        badge.textContent = status;

        badge.style.background =
            status === "Fully Received"
                ? "#dcece2"
                : status === "Cancelled"
                    ? "#f8d7da"
                    : "#fff0d5";

        badge.style.color =
            status === "Fully Received"
                ? "#3d785b"
                : status === "Cancelled"
                    ? "#9b3944"
                    : "#9a6b25";
    }

    const matching = orderItems.filter(
        (entry) =>
            String(entry.po_id) === String(order.po_id)
    );

    if (viewItems) {
        viewItems.replaceChildren();

        if (!matching.length) {
            const empty =
                document.createElement("p");

            empty.textContent = "No items recorded.";

            viewItems.appendChild(empty);
        } else {
            matching.forEach((entry) => {
                const itemName = items.find(
                    (item) =>
                        String(item.item_id) ===
                        String(entry.item_id)
                )?.item_name ?? "Unknown Item";

                const card =
                    document.createElement("div");

                card.className = "po-item-card";

                const top =
                    document.createElement("div");

                top.className = "po-item-card-top";

                const name =
                    document.createElement("strong");

                name.textContent = itemName;

                const subtotal =
                    document.createElement("span");

                subtotal.textContent =
                    formatPeso(entry.subtotal);

                top.append(name, subtotal);

                const details =
                    document.createElement("p");

                details.textContent =
                    `Quantity: ${entry.quantity_ordered ?? 0} · ` +
                    `Unit cost: ${formatPeso(entry.unit_cost)}`;

                card.append(top, details);

                const allocated = purchaseOrderRequisitions
                    .filter(row =>
                        String(row.po_item_id) ===
                        String(entry.po_item_id)
                    )
                    .reduce((sum, row) =>
                        sum + Number(row.quantity_allocated || 0), 0);

                const ordered = Number(entry.quantity_ordered || 0);
                const restock = ordered - allocated;

                const breakdown = document.createElement("div");
                breakdown.className = "po-item-allocation";

                if (restock >= 0) {
                    breakdown.innerHTML = `
                        <div>
                            <span>Requisition Allocation</span>
                            <strong>${allocated}</strong>
                        </div>
                        <div>
                            <span>Inventory Restocking</span>
                            <strong>${restock}</strong>
                        </div>
                    `;
                } else {
                    breakdown.textContent =
                        "Allocation requires verification.";
                }

                card.appendChild(breakdown);

                viewItems.appendChild(card);
            });
        }
    }

    viewModal.hidden = false;
    void loadPoEmail(order);
    void loadPurchaseApproval(order);
    void loadPurchaseAllocationDetails(order);

    $("closeViewPurchaseModal")?.focus();
}
/* ==========================================
   MARK PURCHASE ORDER AS ORDERED
========================================== */
function showOrderedConfirmation(poNumber) {
    return new Promise((resolve) => {
        const modal = $("confirmOrderedModal");
        const number = $("confirmOrderedNumber");
        const confirmBtn = $("approveOrderedBtn");
        const cancelBtn = $("cancelOrderedBtn");

        if (!modal || !number || !confirmBtn || !cancelBtn) {
            console.error("Ordered confirmation modal is missing.");
            resolve(false);
            return;
        }

        number.textContent = poNumber;
        modal.hidden = false;
        confirmBtn.focus();

        function finish(confirmed) {
            modal.hidden = true;

            confirmBtn.removeEventListener("click", onConfirm);
            cancelBtn.removeEventListener("click", onCancel);
            modal.removeEventListener("click", onBackdrop);
            document.removeEventListener("keydown", onEscape, true);

            resolve(confirmed);
        }

        function onConfirm() {
            finish(true);
        }

        function onCancel() {
            finish(false);
        }

        function onBackdrop(event) {
            if (event.target === modal) {
                finish(false);
            }
        }

        function onEscape(event) {
            if (event.key === "Escape") {
                event.preventDefault();
                event.stopImmediatePropagation();
                finish(false);
            }
        }

        confirmBtn.addEventListener("click", onConfirm);
        cancelBtn.addEventListener("click", onCancel);
        modal.addEventListener("click", onBackdrop);
        document.addEventListener("keydown", onEscape, true);
    });
}
function showOrderedSuccess(poNumber) {
    const modal = document.createElement("div");

    modal.className = "po-confirm-overlay";

    modal.innerHTML = `
        <div class="po-confirm-card"
             role="dialog"
             aria-modal="true"
             aria-labelledby="orderedSuccessTitle">

            <div class="po-confirm-icon">✓</div>

            <h2 id="orderedSuccessTitle">
                Purchase Order Confirmed
            </h2>

            <p class="po-confirm-description">
                Purchase Order
                <strong>${escapeHTML(poNumber)}</strong>
                has been successfully marked as Ordered.
            </p>

            <div class="po-confirm-details">
                The Purchase Order is now awaiting
                supplier delivery.
            </div>

            <div class="po-confirm-actions">
                <button type="button"
                        class="po-confirm-approve"
                        id="closeOrderedSuccess">
                    Done
                </button>
            </div>
        </div>
    `;

    document.body.appendChild(modal);

    const closeButton = modal.querySelector(
        "#closeOrderedSuccess"
    );

    function closeSuccess() {
        modal.remove();
    }

    closeButton.addEventListener("click", closeSuccess);
    closeButton.focus();
}
function showOrderedMessage(title, message) {
    const modal = document.createElement("div");
    modal.className = "po-confirm-overlay";

    const card = document.createElement("div");
    card.className = "po-confirm-card";
    card.setAttribute("role", "alertdialog");
    card.setAttribute("aria-modal", "true");

    const icon = document.createElement("div");
    icon.className = "po-confirm-icon";
    icon.textContent = "!";

    const heading = document.createElement("h2");
    heading.textContent = title;

    const description = document.createElement("p");
    description.className = "po-confirm-description";
    description.textContent = message;

    const actions = document.createElement("div");
    actions.className = "po-confirm-actions";

    const button = document.createElement("button");
    button.type = "button";
    button.className = "po-confirm-approve";
    button.textContent = "OK";

    actions.appendChild(button);
    card.append(icon, heading, description, actions);
    modal.appendChild(card);
    document.body.appendChild(modal);

    function closeMessage() {
        modal.remove();
    }

    button.addEventListener("click", closeMessage);
    button.focus();
}
let isMarkingAsOrdered = false;

async function markPurchaseOrderAsOrdered(poId) {
    if (isMarkingAsOrdered) return;
    if (!requireAction("purchasing.order")) return;

    const order = purchaseOrders.find(
        entry => String(entry.po_id) === String(poId)
    );

    if (!order) {
        showOrderedMessage("Purchase Order Not Found",
            "Refresh the Purchase Orders list and try again.");
        return;
    }

    if (order.approval_status !== "Approved" ||
        order.purchase_status !== "Pending") {
        showOrderedMessage("Purchase Order Unavailable",
            `This order cannot be marked as Ordered. Current status: ${order.purchase_status ?? "Unknown"}.`);
        return;
    }

    const confirmed = await showOrderedConfirmation(order.po_number);
    if (!confirmed) return;

    const button = $("markAsOrderedBtn");
    isMarkingAsOrdered = true;
    if (button) {
        button.disabled = true;
        button.textContent = "Processing...";
        button.setAttribute("aria-busy", "true");
    }

    try {
        const { data, error } = await supabase.rpc(
            "mark_purchase_order_as_ordered",
            { p_po_id: Number(poId) }
        );
        if (error) throw error;

        const result = Array.isArray(data) ? data[0] : data;
        const payload = typeof result === "string" ? JSON.parse(result) : result;
        if (!payload || payload.success !== true) {
            throw new Error(payload?.message || payload?.error ||
                "The database did not confirm the order update.");
        }

        await Promise.all([loadPurchasingData(), loadPurchaseRequests()]);
        closeViewModal();

        showOrderedMessage(
            "Purchase Order Marked as Ordered",
            `${order.po_number} is now Ordered. Supplier email status: ${payload.email_status || "Pending"}. Check Supplier Email in the order details for the latest status.`
        );
    } catch (error) {
        console.error("Mark as Ordered failed:", error);
        showOrderedMessage(
            "Unable to Mark as Ordered",
            error?.message || "An unexpected error occurred. Check the browser console and Supabase RPC logs."
        );
    } finally {
        isMarkingAsOrdered = false;
        if (button) {
            button.disabled = false;
            button.textContent = "Mark as Ordered";
            button.removeAttribute("aria-busy");
        }
    }
}
function closeViewModal() {
    ++purchaseOrderRestockVersion;
    ++poReviewVersion;
    currentReviewOrder = null;
    ++emailViewVersion;
    emailViewOrder = null;
    retryEmailId = null;
    const modal = $("viewPurchaseModal");

    if (modal) {
        modal.hidden = true;
    }
}

/* ==========================================
   CREATE PURCHASE ORDER FORM
========================================== */

let priceVersion = 0;
let inventoryPriceReady = false;
async function fetchInventoryPrice(entry) {
    const {data,error} = await supabase.from("items").select("unit_cost").eq("item_id",entry.item_id).eq("is_active",true).single();
    if (error) throw error;
    const price = Number(data?.unit_cost);
    if (data?.unit_cost == null || !Number.isFinite(price) || price < 0) throw new Error("Inventory price unavailable.");
    return Number(price.toFixed(2));
}
/* PITAKE COMBINED PURCHASE V1 */

function updateCombinedPurchaseBreakdown() {
    const quantity = Number($("purchaseQuantity")?.value);

    const valid =
        Number.isSafeInteger(quantity) &&
        quantity > 0 &&
        quantity <= 2147483647;

    const shortage = selectedRequisitionItem
        ? Math.max(0, remainingShortage(selectedRequisitionItem))
        : 0;

    const allocated = valid
        ? Math.min(quantity, shortage)
        : 0;

    const restock = valid
        ? Math.max(0, quantity - allocated)
        : 0;

    const unitCost = Number($("purchaseUnitCost")?.value);

    setText("poRemainingShortage", shortage);
    setText("poAllocatedQuantity", allocated);
    setText("poRestockQuantity", restock);

    setText(
        "poAllocatedCost",
        inventoryPriceReady
            ? formatPeso(allocated * unitCost)
            : "—"
    );

    setText(
        "poRestockCost",
        inventoryPriceReady
            ? formatPeso(restock * unitCost)
            : "—"
    );

    setText(
        "poPurchaseType",
        restock > 0
            ? "Combined Purchase"
            : "Requisition Shortage"
    );

    const notice = $("poCombinedApprovalNotice");

    if (notice) {
        notice.hidden = restock === 0;
    }
}

function updateEstimatedTotal() {
    updateCombinedPurchaseBreakdown();
    const quantity = Number($("purchaseQuantity").value);
    setText("purchaseEstimatedTotal", inventoryPriceReady && Number.isSafeInteger(quantity) && quantity > 0 ? formatPeso(quantity * Number($("purchaseUnitCost").value)) : "—");
}
async function loadInventoryPrice(entry) {
    const version = ++priceVersion;
    inventoryPriceReady = false;
    $("purchaseUnitCost").value = "";
    setText("purchasePriceHint", "Loading inventory price...");
    updateEstimatedTotal();
    syncPOSupplierButton();
    try {
        const price = await fetchInventoryPrice(entry);
        if (version !== priceVersion) return;
        $("purchaseUnitCost").value = price.toFixed(2);
        inventoryPriceReady = true;
        setText("purchasePriceHint", "Automatically retrieved from Inventory.");
    } catch (error) {
        if (version !== priceVersion) return;
        setText("purchasePriceHint", "Price unavailable. Close and reopen the form.");
    } finally {
        if (version === priceVersion) { updateEstimatedTotal(); syncPOSupplierButton(); }
    }
}
let supplierLookupVersion = 0;
let eligibleSuppliers = [];
let supplierLookupReady = false;
function syncPOSupplierButton() {
    const button = $("purchaseForm").querySelector('button[type="submit"]');
    button.disabled = isSubmittingPurchase || !inventoryPriceReady || !supplierLookupReady || !eligibleSuppliers.some(s => String(s.supplier_id) === $("purchaseSupplier").value);
}
async function fetchEligibleSuppliers(entry) {
    const {data,error} = await supabase.rpc("get_eligible_requisition_suppliers", {p_requisition_item_id: entry.requisition_item_id});
    if (error) throw error;
    return data ?? [];
}
async function loadPOSuppliers(entry, previous = "") {
    const version = ++supplierLookupVersion;
    const select = $("purchaseSupplier");
    supplierLookupReady = false;
    eligibleSuppliers = [];
    select.disabled = true;
    select.replaceChildren(new Option("Checking eligible suppliers...", ""));
    setText("purchaseSupplierHint", "Matching inventory item to active suppliers...");
    syncPOSupplierButton();
    try {
        const rows = await fetchEligibleSuppliers(entry);
        if (version !== supplierLookupVersion) return;
        eligibleSuppliers = rows;
        select.replaceChildren(new Option(rows.length ? "Select an eligible supplier" : "No eligible supplier", ""));
        for (const s of rows) select.add(new Option(s.supplier_name + (s.is_assigned ? " (Assigned)" : ""), String(s.supplier_id)));
        const auto = rows.length === 1 ? rows[0] : null;
        select.value = rows.some(s => String(s.supplier_id) === previous) ? previous : auto ? String(auto.supplier_id) : "";
        select.disabled = rows.length <= 1;
        supplierLookupReady = true;
        setText("purchaseSupplierHint", !rows.length ? "No active supplier provides this item or matches the assigned supplier. Update the supplier catalog before purchasing." : rows[0].is_assigned ? "Requisition-assigned supplier selected." : rows.length === 1 ? "Only eligible supplier selected automatically." : "Choose one of the eligible suppliers.");
    } catch (error) {
        if (version !== supplierLookupVersion) return;
        select.replaceChildren(new Option("Supplier lookup unavailable", ""));
        setText("purchaseSupplierHint", "Unable to check suppliers. Close and reopen the form. " + error.message);
    } finally { if (version === supplierLookupVersion) syncPOSupplierButton(); }
}

function resetPurchaseForm() {
    const form = $("purchaseForm");

    form?.reset();
    ++priceVersion;
    inventoryPriceReady = false;
    setText("purchasePriceHint", "");
    updateEstimatedTotal();
    ++supplierLookupVersion;
    eligibleSuppliers = [];
    supplierLookupReady = false;
    $("purchaseSupplier").replaceChildren(new Option("Select an eligible supplier", ""));
    $("purchaseSupplier").disabled = true;
    setText("purchaseSupplierHint", "");
    syncPOSupplierButton();

    selectedRequisition = null;
    selectedRequisitionItem = null;

    const itemSelect = $("purchaseItem");
    const quantityInput = $("purchaseQuantity");
    const purposeInput = $("purchasePurpose");
    const supplierSelect = $("purchaseSupplier");

    if (itemSelect) {
        itemSelect.disabled = false;
    }

    if (quantityInput) {
        quantityInput.removeAttribute("max");
    }

    if (purposeInput) {
        purposeInput.readOnly = false;
    }

    if (supplierSelect) {
        supplierSelect.required = false;
    }
}

function closePurchaseModal() {
    if (isSubmittingPurchase) return;

    const modal = $("purchaseModal");

    if (modal) {
        modal.hidden = true;
    }

    resetPurchaseForm();
}

function openPOFromRequisition(button) {
    if (isSubmittingPurchase || !requireAction("purchasing.create")) return;

    const requisition = purchaseRequestRecords.find(
        (request) =>
            String(request.requisition_id) ===
            button.dataset.requisitionId
    );

    const entry = requisition?.requisition_items?.find(
        (item) =>
            String(item.requisition_item_id) ===
            button.dataset.requisitionItemId
    );

    if (!requisition || !entry) {
        alert("Requisition item was not found.");
        return;
    }

    const shortage = remainingShortage(entry);

    if (
        requisition.status !== "Approved" ||
        requestQuantities(entry).invalid ||
        !Number.isInteger(shortage) ||
        shortage <= 0
    ) {
        alert(
            "Only Approved requisitions with a remaining " +
            "shortage can create a Purchase Order."
        );

        return;
    }

    const modal = $("purchaseModal");
    const form = $("purchaseForm");
    const itemSelect = $("purchaseItem");
    const quantityInput = $("purchaseQuantity");
    const costInput = $("purchaseUnitCost");
    const supplierSelect = $("purchaseSupplier");
    const purposeInput = $("purchasePurpose");

    if (
        !modal ||
        !form ||
        !itemSelect ||
        !quantityInput ||
        !costInput
    ) {
        alert("Purchase Order form is unavailable.");
        return;
    }

    resetPurchaseForm();

    itemSelect.value = String(entry.item_id);

    if (itemSelect.value !== String(entry.item_id)) {
        alert(
            "The requested item is not available " +
            "in the Purchase Order form."
        );

        return;
    }

    selectedRequisition = requisition;
    selectedRequisitionItem = entry;

    itemSelect.disabled = true;

    quantityInput.value = shortage;
    quantityInput.min = "1";
    quantityInput.max = "2147483647";
    quantityInput.step = "1";

    costInput.value = "";

    if (purposeInput) {
        purposeInput.value =
            requisition.purpose ?? "";

        purposeInput.readOnly = true;
    }

    if (supplierSelect) {
        supplierSelect.required = true;
    }

    modal.hidden = false;

    void loadPOSuppliers(entry);
    void loadInventoryPrice(entry);
}

/* ==========================================
   SAVE PURCHASE ORDER USING SUPABASE RPC
========================================== */

function showPOConfirmation(details) {
    return new Promise((resolve) => {
        const modal = $("confirmPOModal");
        const detailsBox = $("confirmPODetails");
        const confirmButton = $("approvePOConfirmation");
        const cancelButton = $("cancelPOConfirmation");

        if (
            !modal ||
            !detailsBox ||
            !confirmButton ||
            !cancelButton
        ) {
            console.error("PO confirmation modal is missing.");
            resolve(false);
            return;
        }

        detailsBox.innerHTML = `
            <div><strong>Requisition:</strong>
                ${escapeHTML(details.requisition)}
            </div>
            <div><strong>Item:</strong>
                ${escapeHTML(details.item)}
            </div>
            <div><strong>Supplier:</strong>
                ${escapeHTML(details.supplier)}
            </div>
            <div><strong>Quantity:</strong>
                ${escapeHTML(details.quantity)}
            </div>
            <div><strong>For requisition:</strong>
    ${escapeHTML(details.allocated)}
</div>
<div><strong>For inventory restocking:</strong>
    ${escapeHTML(details.restock)}
</div>
<div><strong>Approval:</strong>
    ${details.restock > 0
        ? "Pending Approval"
        : "Automatically Approved"}
</div>
<div><strong>Unit Cost:</strong>
                ${formatPeso(details.unitCost)}
            </div>
            <div><strong>Total:</strong>
                ${formatPeso(details.total)}
            </div>
        `;

        modal.hidden = false;
        confirmButton.focus();

        function finish(confirmed) {
            modal.hidden = true;

            confirmButton.removeEventListener(
                "click", onConfirm
            );
            cancelButton.removeEventListener(
                "click", onCancel
            );
            modal.removeEventListener(
                "click", onBackdrop
            );
            document.removeEventListener(
                "keydown", onKeydown
            );

            resolve(confirmed);
        }

        function onConfirm() {
            finish(true);
        }

        function onCancel() {
            finish(false);
        }

        function onBackdrop(event) {
            if (event.target === modal) {
                finish(false);
            }
        }

        function onKeydown(event) {
            if (event.key === "Escape") {
                event.stopImmediatePropagation();
                finish(false);
            }
        }

        confirmButton.addEventListener(
            "click", onConfirm
        );
        cancelButton.addEventListener(
            "click", onCancel
        );
        modal.addEventListener(
            "click", onBackdrop
        );
        document.addEventListener(
            "keydown", onKeydown, true
        );
    });
}

async function submitPurchaseOrder(event) {
    event.preventDefault();
    event.stopImmediatePropagation();

    if (isSubmittingPurchase || !requireAction("purchasing.create")) return;

    if (
        !selectedRequisition ||
        !selectedRequisitionItem
    ) {
        alert(
            "Please select Create PO from an " +
            "Approved requisition with a shortage."
        );

        return;
    }

    const quantityInput = $("purchaseQuantity");
    const costInput = $("purchaseUnitCost");
    const supplierSelect = $("purchaseSupplier");

    const quantity = Number(
        quantityInput?.value
    );

    const unitCost = Number(
        costInput?.value
    );

    const supplierId = Number(
        supplierSelect?.value
    );

    const remaining = remainingShortage(
        selectedRequisitionItem
    );

    if (
        requestQuantities(selectedRequisitionItem).invalid ||
        !Number.isInteger(quantity) ||
        quantity < 1 ||
        quantity > 2147483647 || remaining <= 0
    ) {
        alert(
            "Enter a valid positive purchase quantity."
        );

        return;
    }

    if (
        !inventoryPriceReady || !costInput?.value?.trim() ||
        !Number.isFinite(unitCost) ||
        unitCost < 0
    ) {
        alert("Please enter a valid unit cost.");
        return;
    }

    if (
        !Number.isSafeInteger(supplierId) ||
        supplierId <= 0
    ) {
        alert("Please select a supplier.");
        return;
    }

    if (!supplierLookupReady || !eligibleSuppliers.some(s => String(s.supplier_id) === String(supplierId))) {
        showOrderedMessage("Supplier unavailable", "Select an eligible supplier before continuing.");
        return;
    }
    const supplierName = eligibleSuppliers.find(s => String(s.supplier_id) === String(supplierId)).supplier_name;

    const total = quantity * unitCost;

    /* Confirm real database creation */

    
isSubmittingPurchase = true;
let confirmed = false;
try { confirmed = await showPOConfirmation({
    allocated: Math.min(quantity, remaining),
    restock: Math.max(0, quantity - remaining),
    requisition:
        selectedRequisition.requisition_number,
    item:
        selectedRequisitionItem.item_name,
    supplier:
        supplierName,
    quantity:
        quantity,
    unitCost:
        unitCost,
    total:
        total
});
} finally { if (!confirmed) isSubmittingPurchase = false; }

    if (!confirmed) return;

    const submitButton = $("purchaseForm")
        ?.querySelector('button[type="submit"]');

    isSubmittingPurchase = true;

    if (submitButton) {
        submitButton.disabled = true;
        submitButton.textContent =
            "Creating Purchase Order...";
    }

    try {
        const currentPrice = await fetchInventoryPrice(selectedRequisitionItem);
        if (currentPrice !== unitCost) {
            costInput.value = currentPrice.toFixed(2);
            updateEstimatedTotal();
            throw new Error("Inventory price changed. Review the updated price and confirm again.");
        }
        const fresh = await fetchEligibleSuppliers(selectedRequisitionItem);
        if (!fresh.some(s => String(s.supplier_id) === String(supplierId))) {
            await loadPOSuppliers(selectedRequisitionItem);
            throw new Error("Supplier eligibility changed. Review the updated supplier selection.");
        }
        const entryId = String(selectedRequisitionItem.requisition_item_id);
        await loadPurchaseRequests();
        const request = purchaseRequestRecords.find(r => r.requisition_items.some(e => String(e.requisition_item_id) === entryId));
        const entry = request?.requisition_items.find(e => String(e.requisition_item_id) === entryId);
        if (!request || request.status !== "Approved" || requestQuantities(entry).invalid || remainingShortage(entry) !== remaining) {
            $("purchaseModal").hidden = true;
            resetPurchaseForm();
            throw new Error("Requisition availability changed. Reopen the purchase request and review its remaining shortage.");
        }
        const {
            data,
            error
        } = await supabase.rpc(
            "create_purchase_order_from_requisition",
            {
                p_requisition_item_id: Number(
                    selectedRequisitionItem.requisition_item_id
                ),

                p_supplier_id: supplierId,

                p_quantity: quantity,

                p_unit_cost: unitCost
            }
        );

        if (error) {
            throw error;
        }

        const created = Array.isArray(data)
            ? data[0]
            : data;

        if (
            !created?.created_po_id ||
            !created?.created_po_number
        ) {
            throw new Error(
                "The RPC returned no Purchase Order details. " +
                "Check Supabase before retrying."
            );
        }

        /* Close and reset form */

        const modal = $("purchaseModal");

        if (modal) {
            modal.hidden = true;
        }

        resetPurchaseForm();

        alert(
            `Purchase Order ${created.created_po_number} ` +
            "created successfully!"
        );

        /* Refresh Purchase Requests and Orders */

        await Promise.all([
            loadPurchaseRequests(),
            loadPurchasingData()
        ]);

        /* Switch to Purchase Orders tab */

        $("purchaseOrdersTab")?.click();

        console.log(
            "Purchase Order created:",
            created
        );

    } catch (error) {
        console.error(
            "Create Purchase Order failed:",
            error
        );

        alert(
            "Unable to create Purchase Order:\n\n" +
            (error.message ?? "Unknown error") +
            "\n\nIf the request timed out, check the " +
            "Purchase Orders table before retrying."
        );

    } finally {
        isSubmittingPurchase = false;

        if (submitButton) {
            syncPOSupplierButton();
            submitButton.textContent =
                "Create Purchase Order";
        }
    }
}

/* ==========================================
   LOGGED-IN USER PROFILE
========================================== */

async function loadLoggedInUser() {
    try {
        const {
            data: authData,
            error: authError
        } = await supabase.auth.getUser();

        if (authError) {
            throw authError;
        }

        const authUser = authData?.user;

        if (!authUser) {
            console.warn("No logged-in user found.");
            return;
        }

        const {
            data: profile,
            error: profileError
        } = await supabase
            .from("users")
            .select(
                "first_name, last_name, role"
            )
            .eq("id", authUser.id)
            .single();

        if (profileError) {
            throw profileError;
        }

        const fullName = [
            profile.first_name,
            profile.last_name
        ].filter(Boolean).join(" ");

        const initials = [
            profile.first_name?.charAt(0),
            profile.last_name?.charAt(0)
        ].filter(Boolean).join("").toUpperCase();

        setText(
            "userName",
            fullName || "User"
        );

        setText(
            "userRole",
            profile.role || "User"
        );

        setText(
            "userAvatar",
            initials || "U"
        );

    } catch (error) {
        console.error(
            "Unable to load user profile:",
            error
        );

        setText("userName", "User");
        setText("userRole", "Profile unavailable");
        setText("userAvatar", "U");
    }
}

/* ==========================================
   INITIALIZE PURCHASING MODULE
========================================== */

document.addEventListener(
    "DOMContentLoaded",
    async () => {
        if (!await profileReady) return;

        /* Purchase Request filters */

        $("purchaseRequestSearch")?.addEventListener(
            "input",
            renderPurchaseRequests
        );

        $("purchaseRequestStatusFilter")?.addEventListener(
            "change",
            renderPurchaseRequests
        );

        /* Purchase Order filters */

        $("purchaseSearch")?.addEventListener(
            "input",
            renderPurchaseOrders
        );

        $("statusFilter")?.addEventListener(
            "change",
            renderPurchaseOrders
        );

        $("supplierFilter")?.addEventListener(
            "change",
            renderPurchaseOrders
        );

        $("dateFilter")?.addEventListener(
            "change",
            renderPurchaseOrders
        );

        /* Create PO from requisition */

        $("purchaseRequestsBody").addEventListener("click",event=>{
            const b=event.target.closest(".request-eye"); if(b) showRequestDetails(b.dataset.requestId);
        });
        $("requestDetailsItems").addEventListener("click",event=>{
            const b=event.target.closest(".create-po-from-request");
            if(b && !b.disabled) { closeRequestDetails(); openPOFromRequisition(b); }
        });
        $("closeRequestDetails").addEventListener("click",closeRequestDetails);
        $("closeRequestDetailsFooter").addEventListener("click",closeRequestDetails);
        $("requestDetailsModal").addEventListener("click",e=>{if(e.target===$("requestDetailsModal")) closeRequestDetails();});
        document.addEventListener("keydown",e=>{if(e.key==="Escape" && !$("requestDetailsModal").hidden) closeRequestDetails();});

        $("purchaseSupplier").addEventListener("change", syncPOSupplierButton);
        $("purchaseQuantity").addEventListener("input", updateEstimatedTotal);
        /* Purchase Order form submission */

        $("purchaseForm")?.addEventListener(
            "submit",
            submitPurchaseOrder,
            true
        );

        /* Close Create PO modal */

        $("closePurchaseModal")?.addEventListener(
            "click",
            closePurchaseModal
        );

        $("cancelPurchaseBtn")?.addEventListener(
            "click",
            closePurchaseModal
        );

        $("purchaseModal")?.addEventListener(
            "click",
            (event) => {
                if (
                    event.target === $("purchaseModal")
                ) {
                    closePurchaseModal();
                }
            }
        );

        /* View Purchase Order */

        $("purchaseOrdersBody")?.addEventListener(
            "click",
            (event) => {
                const button = event.target.closest(
                    ".view-order-btn"
                );

                if (!button) return;

                showOrderDetails(
                    button.dataset.orderId
                );
            }
        );
/* Mark Purchase Order as Ordered */

document.addEventListener("click", async event => {
    const button = event.target.closest("#markAsOrderedBtn");
    if (!button || button.disabled) return;

    event.preventDefault();
    event.stopPropagation();

    const poId = button.dataset.orderId;
    if (!poId) {
        showOrderedMessage("Missing Purchase Order",
            "The selected Purchase Order ID was not attached to the action button. Close and reopen the order details.");
        return;
    }
    await markPurchaseOrderAsOrdered(poId);
});
        /* Close details drawer */

        $("closeViewPurchaseModal")?.addEventListener(
            "click",
            closeViewModal
        );

        $("closeViewPurchaseBtn")?.addEventListener(
            "click",
            closeViewModal
        );

        $("viewPurchaseModal")?.addEventListener(
            "click",
            (event) => {
                if (
                    event.target === $("viewPurchaseModal")
                ) {
                    closeViewModal();
                }
            }
        );

        /* Escape key */

        document.addEventListener(
            "keydown",
            (event) => {
                if (event.key !== "Escape") {
                    return;
                }

                if (
                    $("purchaseModal") &&
                    !$("purchaseModal").hidden
                ) {
                    closePurchaseModal();
                }

                if (
                    $("viewPurchaseModal") &&
                    !$("viewPurchaseModal").hidden
                ) {
                    closeViewModal();
                }
            }
        );

        /* Initial data loading */

        loadLoggedInUser();
        loadPurchaseRequests();
        loadPurchasingData();

    }
);

// Supplier management
let editingSupplierId = null;
let savingSupplier = false;
const supplierFields = ["supplier_name", "contact_person", "contact_number", "email", "address", "status"];
let supplierCatalog = [];
let catalogItems = [];
let selectedSupplierItems = new Set();
let catalogReady = false;
function suppliedItems(s) {
    return supplierCatalog.filter(x => String(x.supplier_id) === String(s.supplier_id) && x.is_active);
}
function catalogName(id) {
    return catalogItems.find(x => String(x.item_id) === String(id))?.item_name ?? `Item #${id}`;
}
function renderSuppliers() {
    const search = $("supplierSearch").value.trim().toLowerCase();
    const status = $("supplierStatusFilter").value;
    const rows = suppliers.filter(s => (!status || s.status === status) && [s.supplier_id, ...supplierFields.map(k => s[k]), ...suppliedItems(s).map(x => catalogName(x.item_id))].join(" ").toLowerCase().includes(search));
    $("suppliersBody").innerHTML = rows.length ? rows.map(s => `<tr><td>${escapeHTML(s.supplier_id)}</td>${supplierFields.slice(0,-1).map(k => `<td>${escapeHTML(s[k] ?? "—")}</td>`).join("")}<td>${suppliedItems(s).map(x => `<div class="supplier-item-chip">${escapeHTML(catalogName(x.item_id))}</div>`).join("") || "No supplied items"}</td><td><span class="po-status po-status-${s.status === "Active" ? "approved" : "cancelled"}">${escapeHTML(s.status)}</span></td><td>${allowed("supplier.manage") ? `<button type="button" class="view-order-btn edit-supplier" data-id="${escapeHTML(s.supplier_id)}">Edit</button>` : "—"}</td></tr>`).join("") : '<tr><td colspan="9" class="empty-message">No matching suppliers found.</td></tr>';
    setText("supplierCount", `Showing ${rows.length} of ${suppliers.length} suppliers`);
}
async function refreshSuppliers() {
    catalogReady = false;
    const results = await Promise.all([supabase.from("suppliers").select("*").order("supplier_name"), supabase.from("supplier_items").select("supplier_id,item_id,is_active"), supabase.from("items").select("item_id,item_name,is_active").order("item_name")]);
    for (const r of results) if (r.error) throw r.error;
    [suppliers,supplierCatalog,catalogItems] = results.map(r => r.data ?? []);
    catalogReady = true;
    const filter = $("supplierFilter").value;
    populateSuppliers();
    $("supplierFilter").value = filter;
    renderSuppliers();
    renderPurchaseOrders();
}
function renderSupplierChoices() {
    const q = $("supplierItemSearch").value.trim().toLowerCase();
    $("supplierItemChoices").innerHTML = catalogItems.filter(i => i.is_active && i.item_name.toLowerCase().includes(q)).map(i => `<label class="supplier-choice"><input type="checkbox" value="${escapeHTML(i.item_id)}" ${selectedSupplierItems.has(String(i.item_id)) ? 'checked' : ''}>${escapeHTML(i.item_name)}</label>`).join("") || '<p>No matching active items.</p>';
    setText("supplierSelectedCount", `${selectedSupplierItems.size} selected`);
}
async function openSupplierForm(s = null) {
    if (savingSupplier || !requireAction("supplier.manage")) return;
    if (!catalogReady) { showOrderedMessage("Catalog unavailable", "Reload the Suppliers tab before editing."); return; }
    editingSupplierId = s?.supplier_id ?? null;
    $("supplierForm").reset();
    selectedSupplierItems = new Set(s ? suppliedItems(s).filter(x => catalogItems.some(i => String(i.item_id) === String(x.item_id) && i.is_active)).map(x => String(x.item_id)) : []);
    supplierFields.forEach(k => { $("supplier_" + k).value = s?.[k] ?? (k === "status" ? "Active" : ""); });
    setText("supplierModalTitle", s ? "Edit Supplier" : "Add Supplier");
    setText("supplierFormMessage", s && suppliedItems(s).length !== selectedSupplierItems.size ? "Inactive inventory items will be removed when saved." : "");
    renderSupplierChoices();
    $("supplierModal").hidden = false;
    $("supplier_supplier_name").focus();
}
function closeSupplierForm() {
    if (savingSupplier) return;
    $("supplierModal").hidden = true;
    $("addSupplierBtn").focus();
}
document.addEventListener("DOMContentLoaded", async () => {
    if (!await profileReady) return;
    $("suppliersTab").addEventListener("click", async () => {
        try { await refreshSuppliers(); } catch (e) { $("suppliersBody").innerHTML = `<tr><td colspan="9" class="empty-message">${escapeHTML(e.message)}</td></tr>`; }
    });
    $("supplierItemSearch").addEventListener("input", renderSupplierChoices);
    $("supplierItemChoices").addEventListener("change", e => {
        if (e.target.type !== "checkbox") return;
        if (e.target.checked) selectedSupplierItems.add(e.target.value); else selectedSupplierItems.delete(e.target.value);
        setText("supplierSelectedCount", `${selectedSupplierItems.size} selected`);
    });
    $("supplierSearch").addEventListener("input", renderSuppliers);
    $("supplierStatusFilter").addEventListener("change", renderSuppliers);
    $("addSupplierBtn").addEventListener("click", () => openSupplierForm());
    $("suppliersBody").addEventListener("click", async e => {
        const b = e.target.closest(".edit-supplier");
        if (b) { const s = suppliers.find(s => String(s.supplier_id) === b.dataset.id); if (s) openSupplierForm(s); }
    });
    $("closeSupplierModal").addEventListener("click", closeSupplierForm);
    $("cancelSupplierBtn").addEventListener("click", closeSupplierForm);
    $("supplierModal").addEventListener("click", e => { if (e.target === $("supplierModal")) closeSupplierForm(); });
    document.addEventListener("keydown", e => { if (e.key === "Escape" && !$("supplierModal").hidden) closeSupplierForm(); });
    $("supplierForm").addEventListener("submit", async e => {
        e.preventDefault();
        if (savingSupplier || !requireAction("supplier.manage")) return;
        const payload = Object.fromEntries(supplierFields.map(k => [k, $("supplier_" + k).value.trim()]));
        if (supplierFields.some(k => !payload[k])) { setText("supplierFormMessage", "Please complete all fields."); return; }
        if (!selectedSupplierItems.size) { setText("supplierFormMessage", "Select at least one supplied item."); return; }
        savingSupplier = true;
        $("saveSupplierBtn").disabled = true;
        setText("supplierFormMessage", "Saving...");
        try {
            const args = Object.fromEntries(Object.entries(payload).map(([k,v]) => ["p_" + k,v]));
            args.p_item_ids = [...selectedSupplierItems];
            if (editingSupplierId !== null) args.p_supplier_id = editingSupplierId;
            const {data,error} = await supabase.rpc(editingSupplierId === null ? "create_supplier_with_items" : "update_supplier_with_items", args);
            if (error) throw error;
            if (data == null) throw new Error("No saved supplier was returned.");
            $("supplierModal").hidden = true;
            try { await refreshSuppliers(); } catch (e) { showOrderedMessage("Supplier saved", "Refresh the page to reload suppliers: " + e.message); return; }
            showOrderedMessage("Supplier saved", "Supplier information was saved successfully.");
        } catch (e) { setText("supplierFormMessage", e.message + " — Check supplier records before retrying if the result is uncertain."); }
        finally { savingSupplier = false; $("saveSupplierBtn").disabled = false; }
    });
});


/* PITAKE PO APPROVAL UI V1 */

let currentReviewOrder = null;
let poReviewVersion = 0;
let poReviewBusy = false;

function canReviewPurchase(order) {
    if (!order || !purchasingProfile) return false;

    if (order.approval_status !== "Pending" ||
        order.purchase_status !== "Pending" ||
        order.payment_status !== "Unpaid") {
        return false;
    }

    if (!allowed("purchasing.approve")) return false;

    if (purchasingProfile.role !== "Admin" &&
        String(order.created_by) ===
        String(purchasingProfile.id)) {
        return false;
    }

    return true;
}

async function loadPurchaseApproval(order) {
    const version = ++poReviewVersion;

    currentReviewOrder = order;

    const controls = $("poApprovalControls");
    const history = $("poApprovalHistory");

    controls.hidden = !canReviewPurchase(order);

    $("approvePurchaseBtn").disabled = poReviewBusy;
    $("rejectPurchaseBtn").disabled = poReviewBusy;
    $("poReviewRemarks").value = "";
    $("poReviewFeedback").textContent = "";

    if (order.approval_status === "Pending") {
        $("poApprovalNotice").textContent =
            canReviewPurchase(order)
                ? "Review the full purchase amount and quantity breakdown before making a decision."
                : "This purchase is awaiting an authorized review.";
    } else {
        $("poApprovalNotice").textContent =
            `Approval status: ${order.approval_status}`;
    }

    history.textContent = "Loading approval history...";

    try {
        const { data, error } = await supabase
            .from("purchase_order_approvals")
            .select("reviewed_by,decision,remarks,reviewed_at")
            .eq("po_id", order.po_id)
            .order("reviewed_at", { ascending: false });

        if (version !== poReviewVersion) return;
        if (error) throw error;

        history.replaceChildren();

        if (!data?.length) {
            history.textContent =
                "No manual approval history recorded.";
            return;
        }

        for (const review of data) {
            const record = document.createElement("div");
            record.className = "po-review-record";

            const reviewer = getCreatorName(review.reviewed_by);

            record.textContent = [
                review.decision,
                `Reviewed by: ${reviewer}`,
                `Date: ${formatDate(review.reviewed_at)}`,
                `Remarks: ${review.remarks || "None"}`
            ].join("\n");

            history.appendChild(record);
        }

    } catch (error) {
        if (version !== poReviewVersion) return;

        console.error("Approval history:", error);
        history.textContent =
            "Unable to load approval history.";
    }
}

async function submitPurchaseReview(decision) {
    const order = currentReviewOrder;

    if (poReviewBusy || !canReviewPurchase(order)) return;

    const permission = decision === "Approved"
        ? "purchasing.approve"
        : "purchasing.reject";

    if (!requireAction(permission)) return;

    const remarks = $("poReviewRemarks").value.trim();
    const feedback = $("poReviewFeedback");

    if (decision === "Rejected" && !remarks) {
        feedback.textContent =
            "Please provide a rejection reason.";
        $("poReviewRemarks").focus();
        return;
    }

    const action = decision === "Approved"
        ? "Approve"
        : "Reject";

    if (!window.confirm(
        `${action} ${order.po_number} for ${formatPeso(order.total_amount)}?`
    )) return;

    poReviewBusy = true;

    $("approvePurchaseBtn").disabled = true;
    $("rejectPurchaseBtn").disabled = true;

    feedback.textContent = "Submitting review...";

    try {
        const { data, error } = await supabase.rpc(
            "review_purchase_order",
            {
                p_po_id: order.po_id,
                p_decision: decision,
                p_remarks: remarks || null
            }
        );

        if (error) throw error;

        if (data?.success === false) {
            throw new Error(
                data.message || "Review was not completed."
            );
        }

        await Promise.all([
            loadPurchasingData(),
            loadPurchaseRequests()
        ]);

        if (String(currentReviewOrder?.po_id) ===
            String(order.po_id)) {
            closeViewModal();
        }

        showOrderedMessage(
            `Purchase ${decision}`,
            `${order.po_number} has been reviewed.`
        );

    } catch (error) {
        console.error("Purchase review failed:", error);

        if (String(currentReviewOrder?.po_id) ===
            String(order.po_id)) {
            feedback.textContent =
                error.message || "Unable to review purchase.";
        }

    } finally {
        poReviewBusy = false;

        $("approvePurchaseBtn").disabled = false;
        $("rejectPurchaseBtn").disabled = false;
    }
}

$("approvePurchaseBtn")?.addEventListener(
    "click",
    () => submitPurchaseReview("Approved")
);

$("rejectPurchaseBtn")?.addEventListener(
    "click",
    () => submitPurchaseReview("Rejected")
);

// PITAKE RESTOCK DATA V1

let purchasingRestockRecords = [];
let purchasingRestockReady = false;
let purchasingRestockLoading = false;
let selectedPurchasingRestock = null;

const purchasingRestockOpenStatuses = [
    "Pending",
    "Processing",
    "Ordered",
    "Partially Received"
];

async function fetchPurchasingRestockPages(buildQuery) {

    const records = [];
    const batchSize = 500;

    for (let offset = 0; ; offset += batchSize) {

        const { data, error } = await buildQuery()
            .range(offset, offset + batchSize - 1);

        if (error) throw error;

        records.push(...(data || []));

        if (!data || data.length < batchSize) break;
    }

    return records;
}

function canCreateRestockPO(request) {

    return purchasingRestockReady &&
        allowed("purchasing.restock.create") &&
        request &&
        !request.invalid &&
        request.items?.is_active === true &&
        purchasingRestockOpenStatuses.includes(
            request.request_status
        ) &&
        request.remainingToPurchase > 0;
}

async function loadPurchasingRestockRequests() {

    if (!allowed("purchasing.restock.view")) return;

    if (purchasingRestockLoading) return;

    purchasingRestockLoading = true;
    purchasingRestockReady = false;

    const body = $("restockRequestsBody");
    const refresh = $("refreshRestockRequests");

    refresh.disabled = true;
    refresh.textContent = "Refreshing...";

    body.innerHTML = `
        <tr>
            <td colspan="8" class="empty-message">
                Loading inventory restock requests...
            </td>
        </tr>
    `;

    try {

        const [requests, allocations] =
            await Promise.all([

                fetchPurchasingRestockPages(() =>
                    supabase
                        .from("inventory_restock_requests")
                        .select(`
                            restock_request_id,
                            restock_request_number,
                            item_id,
                            requested_by,
                            requested_quantity,
                            reason,
                            remarks,
                            request_status,
                            requested_at,
                            completed_at,
                            current_stock_snapshot,
                            reserved_stock_snapshot,
                            minimum_stock_snapshot,
                            items(
                                item_name,
                                unit,
                                unit_cost,
                                is_active
                            )
                        `)
                        .order("restock_request_id", {
                            ascending: false
                        })
                ),

                fetchPurchasingRestockPages(() =>
                    supabase
                        .from("inventory_restock_purchase_items")
                        .select(`
                            restock_allocation_id,
                            restock_request_id,
                            po_item_id,
                            quantity_allocated,
                            quantity_fulfilled,
                            allocation_status,
                            purchase_order_items(
                                quantity_ordered,
                                purchase_orders(
                                    po_id,
                                    po_number,
                                    approval_status,
                                    purchase_status
                                )
                            )
                        `)
                        .order("restock_allocation_id")
                )
            ]);

        const allocationMap = new Map();

        for (const allocation of allocations) {

            const key = String(
                allocation.restock_request_id
            );

            if (!allocationMap.has(key)) {
                allocationMap.set(key, []);
            }

            allocationMap.get(key).push(allocation);
        }

        purchasingRestockRecords = requests.map(request => {

            const linkedAllocations =
                allocationMap.get(
                    String(request.restock_request_id)
                ) || [];

            const requested = Number(
                request.requested_quantity
            );

            let committed = 0;
            let received = 0;

            let invalid =
                !Number.isSafeInteger(requested) ||
                requested <= 0 ||
                !request.items;

            for (const allocation of linkedAllocations) {

                const allocated = Number(
                    allocation.quantity_allocated
                );

                const fulfilled = Number(
                    allocation.quantity_fulfilled
                );

                const po = allocation
                    .purchase_order_items
                    ?.purchase_orders;

                if (
                    !po ||
                    !Number.isSafeInteger(allocated) ||
                    !Number.isSafeInteger(fulfilled) ||
                    allocated <= 0 ||
                    fulfilled < 0 ||
                    fulfilled > allocated
                ) {
                    invalid = true;
                    continue;
                }

                const active =
                    allocation.allocation_status === "Active" &&
                    po.approval_status !== "Rejected" &&
                    po.purchase_status !== "Cancelled";

                received += fulfilled;

                committed += active
                    ? allocated
                    : fulfilled;
            }

            if (
                !Number.isSafeInteger(committed) ||
                !Number.isSafeInteger(received) ||
                committed > requested ||
                received > committed
            ) {
                invalid = true;
            }

            return {
                ...request,
                requested,
                committed,
                received,
                remainingToPurchase: requested - committed,
                remainingToReceive: requested - received,
                allocations: linkedAllocations,
                invalid
            };
        });

        purchasingRestockReady = true;

        renderPurchasingRestockRequests();

    } catch (error) {

        console.error(
            "Restock requests loading failed:",
            error
        );

        purchasingRestockRecords = [];
        purchasingRestockReady = false;

        body.innerHTML = `
            <tr>
                <td colspan="8" class="empty-message">
                    Unable to load restock requests.
                    ${escapeHTML(error.message)}
                </td>
            </tr>
        `;

        setText(
            "restockRequestCount",
            "Request data unavailable"
        );

    } finally {

        purchasingRestockLoading = false;
        refresh.disabled = false;
        refresh.textContent = "Refresh";
    }
}

function renderPurchasingRestockRequests() {

    if (!purchasingRestockReady) return;

    const search = $("restockRequestSearch")
        .value.trim().toLowerCase();

    const status =
        $("restockRequestStatusFilter").value;

    const filtered = purchasingRestockRecords.filter(
        request => {

            const searchable = [
                request.restock_request_number,
                request.items?.item_name,
                request.reason
            ].join(" ").toLowerCase();

            return searchable.includes(search) &&
                (
                    !status ||
                    request.request_status === status
                );
        }
    );

    const body = $("restockRequestsBody");

    body.innerHTML = filtered.length
        ? filtered.map(request => `

            <tr>
                <td>
                    <strong>
                        ${escapeHTML(
                            request.restock_request_number
                        )}
                    </strong>
                </td>

                <td>
                    ${escapeHTML(
                        request.items?.item_name ||
                        "Unavailable item"
                    )}
                </td>

                <td>${request.requested}</td>

                <td>
                    ${request.invalid
                        ? "-"
                        : request.committed}
                </td>

                <td>
                    ${request.invalid
                        ? "-"
                        : request.received}
                </td>

                <td>
                    <strong>
                        ${request.invalid
                            ? "-"
                            : request.remainingToPurchase}
                    </strong>
                </td>

                <td>
                    <span class="purchase-restock-status"
                        data-status="${escapeHTML(
                            request.request_status
                        )}">
                        ${escapeHTML(
                            request.request_status
                        )}
                    </span>

                    ${request.invalid
                        ? `<small class="restock-data-warning">
                            Requires verification
                           </small>`
                        : ""}
                </td>

                <td>
                    <div class="purchase-restock-actions">

                        <button type="button"
                            class="view-order-btn"
                            data-restock-view="${escapeHTML(
                                request.restock_request_id
                            )}">
                            View Details
                        </button>

                        ${canCreateRestockPO(request)
                            ? `
                            <button type="button"
                                class="restock-create-po-btn"
                                data-restock-create="${escapeHTML(
                                    request.restock_request_id
                                )}">
                                Create PO
                            </button>
                            `
                            : ""}
                    </div>
                </td>
            </tr>

        `).join("")
        : `
            <tr>
                <td colspan="8" class="empty-message">
                    No matching restock requests found.
                </td>
            </tr>
        `;

    setText(
        "restockRequestCount",
        `Showing ${filtered.length} of ` +
        `${purchasingRestockRecords.length} requests`
    );
}

// ==========================================
// RESTOCK REQUEST DETAILS
// ==========================================

function openPurchasingRestockDetails(request) {

    const dialog = $("purchasingRestockDetailsDialog");

    selectedPurchasingRestock = request;

    const linkedOrders = request.allocations
        .map(allocation => {

            const po = allocation
                .purchase_order_items
                ?.purchase_orders;

            if (!po) return "Unavailable purchase order";

            return `${po.po_number} - ` +
                `${po.approval_status} / ` +
                `${po.purchase_status}`;
        })
        .join("\n");

    const fields = [
        ["Request Number", request.restock_request_number],
        ["Inventory Item", request.items?.item_name],
        ["Status", request.request_status],
        ["Requested Date", formatDate(request.requested_at)],
        ["Requested Quantity", request.requested],
        ["Committed Quantity", request.committed],
        ["Received Quantity", request.received],
        ["Remaining to Purchase", request.remainingToPurchase],
        ["Remaining to Receive", request.remainingToReceive],
        ["Unit Cost", request.items?.unit_cost == null
            ? "Unavailable"
            : formatPeso(request.items.unit_cost)],
        ["Reason", request.reason],
        ["Remarks", request.remarks || "None"],
        ["Linked Purchase Orders", linkedOrders || "None"]
    ];

    $("purchasingRestockDetailsContent").innerHTML =
        fields.map(([label, value], index) => `

            <div class="purchase-restock-detail
                ${index >= 10 ? "full-width" : ""}">
                <span>${escapeHTML(label)}</span>
                <strong>
                    ${escapeHTML(value ?? "-")}
                </strong>
            </div>

        `).join("");

    $("purchasingRestockDetailsCreate").hidden =
        !canCreateRestockPO(request);

    if (!dialog.open) dialog.showModal();
}

// Temporary handoff to Phase 10.6.
// No purchase order is created by this function.


function beginPurchasingRestockPO(request) {
    void openStandaloneRestockPO(request);
}


// ==========================================
// EVENT LISTENERS
// ==========================================

document.addEventListener("DOMContentLoaded", async () => {

    if (!await profileReady) return;

    if (!allowed("purchasing.restock.view")) return;

    const section = $("restockRequestsSection");

    if (!section) return;

    $("restockRequestsTab")
        .addEventListener(
            "click",
            loadPurchasingRestockRequests
        );

    $("refreshRestockRequests")
        .addEventListener(
            "click",
            loadPurchasingRestockRequests
        );

    $("restockRequestSearch")
        .addEventListener(
            "input",
            renderPurchasingRestockRequests
        );

    $("restockRequestStatusFilter")
        .addEventListener(
            "change",
            renderPurchasingRestockRequests
        );

    $("restockRequestsBody")
        .addEventListener("click", event => {

            if (!purchasingRestockReady) return;

            const button = event.target.closest(
                "[data-restock-view], [data-restock-create]"
            );

            if (!button) return;

            const id =
                button.dataset.restockView ||
                button.dataset.restockCreate;

            const request = purchasingRestockRecords.find(
                row => String(row.restock_request_id) === id
            );

            if (!request) return;

            if (button.dataset.restockView) {
                openPurchasingRestockDetails(request);
            } else {
                beginPurchasingRestockPO(request);
            }
        });

    $("closePurchasingRestockDetails")
        .addEventListener("click", () => {
            $("purchasingRestockDetailsDialog").close();
        });

    $("purchasingRestockDetailsCreate")
        .addEventListener("click", () => {

            const freshRequest =
                purchasingRestockRecords.find(
                    row =>
                        String(row.restock_request_id) ===
                        String(
                            selectedPurchasingRestock
                                ?.restock_request_id
                        )
                );

            beginPurchasingRestockPO(freshRequest);
        });

    if (!section.hidden) {
        await loadPurchasingRestockRequests();
    }
});

// PITAKE STANDALONE RESTOCK PO V1

let standaloneRestockRequest = null;
let standaloneRestockSuppliers = [];
let standaloneRestockPrice = null;
let standaloneRestockBusy = false;
let standaloneRestockVersion = 0;

function syncStandaloneRestockPO() {

    const request = standaloneRestockRequest;

    const quantity = Number(
        $("standaloneRestockQuantity").value
    );

    const supplierId =
        $("standaloneRestockSupplier").value;

    const validQuantity =
        request &&
        Number.isSafeInteger(quantity) &&
        quantity > 0 &&
        quantity <= request.remainingToPurchase;

    const validPrice =
        standaloneRestockPrice !== null &&
        Number.isFinite(standaloneRestockPrice) &&
        standaloneRestockPrice >= 0;

    const validSupplier =
        standaloneRestockSuppliers.some(s =>
            String(s.supplier_id) === supplierId
        );

    setText(
        "standaloneRestockTotal",
        formatPeso(
            validQuantity && validPrice
                ? quantity * standaloneRestockPrice
                : 0
        )
    );

    $("submitStandaloneRestockPO").disabled =
        standaloneRestockBusy ||
        !canCreateRestockPO(request) ||
        !validQuantity ||
        !validPrice ||
        !validSupplier;
}

function closeStandaloneRestockPO() {

    if (standaloneRestockBusy) return;

    ++standaloneRestockVersion;

    $("standaloneRestockPODialog").close();
    $("standaloneRestockPOForm").reset();

    standaloneRestockRequest = null;
    standaloneRestockSuppliers = [];
    standaloneRestockPrice = null;
}

async function openStandaloneRestockPO(request) {

    if (
        standaloneRestockBusy ||
        !canCreateRestockPO(request)
    ) {
        return;
    }

    const version = ++standaloneRestockVersion;

    const details = $("purchasingRestockDetailsDialog");

    if (details.open) details.close();

    const dialog = $("standaloneRestockPODialog");
    const supplierSelect = $("standaloneRestockSupplier");

    $("standaloneRestockPOForm").reset();

    standaloneRestockRequest = request;
    standaloneRestockSuppliers = [];
    standaloneRestockPrice = null;

    $("standaloneRestockNumber").value =
        request.restock_request_number;

    $("standaloneRestockItem").value =
        request.items.item_name;

    $("standaloneRestockQuantity").max =
        String(request.remainingToPurchase);

    $("standaloneRestockQuantity").value =
        request.remainingToPurchase;

    $("standaloneRestockPurpose").value =
        request.reason;

    $("standaloneRestockCost").value = "";

    setText(
        "standaloneRestockRemaining",
        request.remainingToPurchase
    );

    setText(
        "standaloneRestockFeedback",
        "Checking inventory price and eligible suppliers..."
    );

    supplierSelect.disabled = true;

    supplierSelect.replaceChildren(
        new Option("Loading suppliers...", "")
    );

    syncStandaloneRestockPO();

    if (!dialog.open) dialog.showModal();

    try {

        const [itemResult, supplierResult] =
            await Promise.all([

                supabase
                    .from("items")
                    .select("item_id,item_name,unit_cost,is_active")
                    .eq("item_id", request.item_id)
                    .single(),

                supabase
                    .from("supplier_items")
                    .select(`
                        supplier_id,
                        is_preferred,
                        suppliers!inner(
                            supplier_id,
                            supplier_name,
                            status
                        )
                    `)
                    .eq("item_id", request.item_id)
                    .eq("is_active", true)
                    .eq("suppliers.status", "Active")
                    .order("is_preferred", {
                        ascending: false
                    })
            ]);

        if (version !== standaloneRestockVersion) return;

        if (itemResult.error) throw itemResult.error;
        if (supplierResult.error) throw supplierResult.error;

        const item = itemResult.data;

        if (!item?.is_active || item.unit_cost == null) {
            throw new Error(
                "Inventory item or price is unavailable."
            );
        }

        const price = Number(item.unit_cost);

        if (!Number.isFinite(price) || price < 0) {
            throw new Error("Invalid inventory price.");
        }

        standaloneRestockPrice = price;

        $("standaloneRestockCost").value =
            String(item.unit_cost);

        standaloneRestockSuppliers =
            (supplierResult.data || [])
                .filter(row =>
                    row.suppliers?.status === "Active"
                )
                .map(row => ({
                    ...row.suppliers,
                    is_preferred: row.is_preferred
                }));

        supplierSelect.replaceChildren(
            new Option("Select an eligible supplier", "")
        );

        for (const supplier of standaloneRestockSuppliers) {

            supplierSelect.add(
                new Option(
                    supplier.supplier_name +
                    (supplier.is_preferred
                        ? " (Preferred)"
                        : ""),
                    String(supplier.supplier_id)
                )
            );
        }

        if (standaloneRestockSuppliers.length === 1) {

            supplierSelect.value = String(
                standaloneRestockSuppliers[0].supplier_id
            );
        }

        supplierSelect.disabled =
            standaloneRestockSuppliers.length === 0;

        setText(
            "standaloneRestockFeedback",
            standaloneRestockSuppliers.length
                ? ""
                : "No active supplier provides this item."
        );

    } catch (error) {

        if (version !== standaloneRestockVersion) return;

        standaloneRestockPrice = null;
        standaloneRestockSuppliers = [];

        setText(
            "standaloneRestockFeedback",
            error.message || "Unable to load purchase details."
        );

    } finally {

        if (version === standaloneRestockVersion) {
            syncStandaloneRestockPO();
        }
    }
}

async function submitStandaloneRestockPurchase(event) {

    event.preventDefault();

    if (
        standaloneRestockBusy ||
        !allowed("purchasing.restock.create") ||
        !canCreateRestockPO(standaloneRestockRequest)
    ) return;

    const request = standaloneRestockRequest;

    const quantity = Number(
        $("standaloneRestockQuantity").value
    );

    const supplierId =
        $("standaloneRestockSupplier").value;

    const supplier = standaloneRestockSuppliers.find(
        row => String(row.supplier_id) === supplierId
    );

    const price = standaloneRestockPrice;

    if (
        !Number.isSafeInteger(quantity) ||
        quantity < 1 ||
        quantity > request.remainingToPurchase ||
        !supplier ||
        price === null ||
        !Number.isFinite(price) ||
        price < 0
    ) {

        setText(
            "standaloneRestockFeedback",
            "Please verify quantity, supplier and unit cost."
        );

        return;
    }

    const confirmed = confirm(
        "Create inventory restock purchase order?\n\n" +
        "Request: " + request.restock_request_number + "\n" +
        "Item: " + request.items.item_name + "\n" +
        "Supplier: " + supplier.supplier_name + "\n" +
        "Quantity: " + quantity + "\n" +
        "Total: " + formatPeso(quantity * price) + "\n\n" +
        "Approval status: Pending"
    );

    if (!confirmed) return;

    standaloneRestockBusy = true;

    const button = $("submitStandaloneRestockPO");

    button.disabled = true;
    button.textContent = "Creating Purchase Order...";

    $("standaloneRestockQuantity").disabled = true;
    $("standaloneRestockSupplier").disabled = true;
    $("cancelStandaloneRestockPO").disabled = true;
    $("closeStandaloneRestockPO").disabled = true;

    setText("standaloneRestockFeedback", "");

    let created = false;

    try {

        const { data, error } = await supabase.rpc(
            "create_purchase_order_from_restock",
            {
                p_restock_request_id:
                    request.restock_request_id,
                p_supplier_id: supplier.supplier_id,
                p_quantity: quantity,
                p_unit_cost: price
            }
        );

        if (error) throw error;

        if (!data?.success) {
            throw new Error(
                "Purchase order creation was not confirmed."
            );
        }

        created = true;

        $("standaloneRestockPODialog").close();

        alert(
            "Purchase Order " + data.po_number +
            " created successfully.\n" +
            "Approval status: Pending"
        );

        await Promise.all([
            loadPurchasingRestockRequests(),
            loadPurchasingData()
        ]);

    } catch (error) {

        console.error("Restock PO error:", error);

        if (created) {
            alert(
                "The purchase order was created, but " +
                "refreshing the page data failed. Reload " +
                "the page before creating another order."
            );
        } else {
            setText(
                "standaloneRestockFeedback",
                (error.message || "Purchase creation failed.") +
                " Refresh the request before retrying."
            );
        }

    } finally {

        standaloneRestockBusy = false;

        button.textContent = "Create Purchase Order";

        $("standaloneRestockQuantity").disabled = false;
        $("standaloneRestockSupplier").disabled = false;
        $("cancelStandaloneRestockPO").disabled = false;
        $("closeStandaloneRestockPO").disabled = false;

        if (created) {
            closeStandaloneRestockPO();
        } else {
            standaloneRestockPrice = null;
            syncStandaloneRestockPO();
        }
    }
}

document.addEventListener("DOMContentLoaded", async () => {

    if (!await profileReady) return;

    if (!allowed("purchasing.restock.create")) return;

    $("standaloneRestockPOForm").addEventListener(
        "submit",
        submitStandaloneRestockPurchase
    );

    $("standaloneRestockQuantity").addEventListener(
        "input",
        syncStandaloneRestockPO
    );

    $("standaloneRestockSupplier").addEventListener(
        "change",
        syncStandaloneRestockPO
    );

    $("closeStandaloneRestockPO").addEventListener(
        "click",
        closeStandaloneRestockPO
    );

    $("cancelStandaloneRestockPO").addEventListener(
        "click",
        closeStandaloneRestockPO
    );

    $("standaloneRestockPODialog").addEventListener(
        "cancel",
        event => {
            event.preventDefault();
            closeStandaloneRestockPO();
        }
    );
});


// PITAKE PO RESTOCK DETAILS V1

async function loadPurchaseAllocationDetails(order) {

    const version = ++purchaseOrderRestockVersion;

    const matching = orderItems.filter(
        row => String(row.po_id) === String(order.po_id)
    );

    setText("viewPurchaseType", "Loading...");
    setText("viewSourceRestock", "Loading...");

    const cards = $("viewItems")
        .querySelectorAll(".po-item-card");

    cards.forEach(card => {
        const breakdown = card.querySelector(
            ".po-item-allocation"
        );

        if (breakdown) {
            breakdown.textContent =
                "Checking purchase allocations...";
        }
    });

    try {

        if (!matching.length) {
            throw new Error("No purchase items found.");
        }

        const itemIds = matching.map(
            row => row.po_item_id
        );

        const canViewRestock = allowed(
            "purchasing.restock.view"
        );

        const requisitionRows =
            await fetchPurchasingRestockPages(() =>
                supabase
                    .from("purchase_order_requisition_items")
                    .select(`
                        allocation_id,
                        po_item_id,
                        quantity_allocated,
                        allocation_status
                    `)
                    .in("po_item_id", itemIds)
                    .order("allocation_id")
            );

        const restockRows = canViewRestock
            ? await fetchPurchasingRestockPages(() =>
                supabase
                    .from("inventory_restock_purchase_items")
                    .select(`
                        restock_allocation_id,
                        po_item_id,
                        quantity_allocated,
                        quantity_fulfilled,
                        allocation_status,
                        inventory_restock_requests(
                            restock_request_number
                        )
                    `)
                    .in("po_item_id", itemIds)
                    .order("restock_allocation_id")
            )
            : [];

        if (version !== purchaseOrderRestockVersion) {
            return;
        }

        const requestNumbers = [...new Set(
            restockRows.map(row =>
                row.inventory_restock_requests
                    ?.restock_request_number
            ).filter(Boolean)
        )];

        let totalRequisition = 0;
        let totalRestock = 0;
        let totalIndependent = 0;
        let unverified = false;

        matching.forEach((entry, index) => {

            const requisitionAllocations =
                requisitionRows.filter(row =>
                    String(row.po_item_id) ===
                    String(entry.po_item_id)
                );

            const independentAllocations =
                restockRows.filter(row =>
                    String(row.po_item_id) ===
                    String(entry.po_item_id)
                );

            const allocated = requisitionAllocations.reduce(
                (sum, row) =>
                    sum + Number(row.quantity_allocated),
                0
            );

            const independent = independentAllocations.reduce(
                (sum, row) =>
                    sum + Number(row.quantity_allocated),
                0
            );

            const ordered = Number(entry.quantity_ordered);
            const unitCost = Number(entry.unit_cost);

            const breakdown = cards[index]?.querySelector(
                ".po-item-allocation"
            );

            if (!breakdown) {
                unverified = true;
                return;
            }

            const valid =
                Number.isSafeInteger(ordered) &&
                Number.isSafeInteger(allocated) &&
                Number.isSafeInteger(independent) &&
                ordered > 0 &&
                allocated >= 0 &&
                independent >= 0 &&
                allocated <= ordered &&
                entry.unit_cost != null &&
                Number.isFinite(unitCost) &&
                unitCost >= 0 &&
                (
                    independent === 0 ||
                    (
                        allocated === 0 &&
                        independent === ordered
                    )
                );

            if (!valid) {
                unverified = true;

                breakdown.textContent =
                    "Allocation requires verification.";

                return;
            }

            let restock;

            if (independent > 0) {

                restock = independent;

            } else if (allocated > 0) {

                restock = ordered - allocated;

            } else {

                unverified = true;

                breakdown.textContent = canViewRestock
                    ? "No linked allocation found."
                    : "Restock allocation details restricted.";

                return;
            }

            totalRequisition += allocated;
            totalRestock += restock;
            totalIndependent += independent;

            breakdown.innerHTML = `
                <div>
                    <span>Requisition Allocation</span>
                    <strong>${allocated}</strong>
                    <small>
                        ${formatPeso(allocated * unitCost)}
                    </small>
                </div>

                <div>
                    <span>Inventory Restocking</span>
                    <strong>${restock}</strong>
                    <small>
                        ${formatPeso(restock * unitCost)}
                    </small>
                </div>
            `;
        });

        let purchaseType = "Requires Verification";

        if (!unverified) {

            if (totalRequisition > 0 && totalRestock > 0) {

                purchaseType = "Combined Purchase";

            } else if (totalIndependent > 0) {

                purchaseType = "Inventory Restocking";

            } else if (totalRequisition > 0) {

                purchaseType = "Requisition Shortage";
            }
        }

        setText("viewPurchaseType", purchaseType);

        setText(
            "viewSourceRestock",
            !canViewRestock
                ? "Restricted"
                : requestNumbers.length
                    ? requestNumbers.join(", ")
                    : "N/A"
        );

    } catch (error) {

        if (version !== purchaseOrderRestockVersion) {
            return;
        }

        console.error(
            "Purchase allocation details error:",
            error
        );

        setText("viewPurchaseType", "Unavailable");
        setText("viewSourceRestock", "Unavailable");

        cards.forEach(card => {

            const breakdown = card.querySelector(
                ".po-item-allocation"
            );

            if (breakdown) {

                breakdown.textContent =
                    "Unable to verify purchase allocations.";
            }
        });
    }
}