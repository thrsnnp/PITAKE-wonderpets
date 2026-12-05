
import { supabase } from "./supabaseClient.js";

import {
    protectPage,
    applyPermissions,
    canAccessModule,
    hasPermission
} from "./permissions.js";

let currentProfile = null;

function isDashboardAdmin() {
    return currentProfile?.role === "Admin";
}

function canViewEventDeliveries() {
    return isDashboardAdmin() ||
        ["Operational", "Marketing"].includes(
            currentProfile?.department
        );
}

function canViewPurchaseOrders() {
    return isDashboardAdmin() ||
        currentProfile?.department === "Financial";
}

function canViewGoodsReceipts() {
    return isDashboardAdmin() ||
        ["Financial", "Operational"].includes(
            currentProfile?.department
        );
}

function canViewSuppliers() {
    return isDashboardAdmin() ||
        ["Financial", "Operational"].includes(
            currentProfile?.department
        );
}

function canViewStockMovements() {
    return isDashboardAdmin() ||
        currentProfile?.department === "Operational";
}

function canViewUserDirectory() {
    return isDashboardAdmin();
}

function canViewEvents() {
    return isDashboardAdmin() ||
        ["Operational", "Marketing"].includes(
            currentProfile?.department
        );
}

async function protectDashboard() {
    const profile = await protectPage("dashboard");

    if (!profile) return false;

    currentProfile = profile;

    const fullName =
        `${profile.first_name} ${profile.last_name}`;

    document.getElementById("welcomeName").textContent =
        profile.first_name;

    document.getElementById("userName").textContent =
        fullName;

    document.getElementById("userRole").textContent =
        profile.department
            ? `${profile.role} · ${profile.department}`
            : profile.role;

    const initials =
        `${profile.first_name.charAt(0)}${profile.last_name.charAt(0)}`
            .toUpperCase();

    document.getElementById("userAvatar").textContent =
        initials;

    const subtitle = document.querySelector(".page-subtitle");

    if (subtitle) {
        subtitle.textContent = isDashboardAdmin()
            ? "Here's what's happening with your studio operations today."
            : `Here's your ${profile.department} department overview today.`;
    }

    applyPermissions(profile);

    return true;
}

async function loadDashboardStats() {
    if (!currentProfile) return;

    function setValue(id, value) {
        const element = document.getElementById(id);

        if (element) {
            element.textContent = value;
        }
    }

    // ========================================
    // 1. INVENTORY STATISTICS
    // ========================================

    async function loadInventoryStats() {
        const { count, error } = await supabase
            .from("items")
            .select("*", { count: "exact", head: true })
            .eq("is_active", true);

        if (error) {
            console.error("Inventory count error:", error);
            setValue("totalInventory", "—");
            return;
        }

        setValue("totalInventory", count ?? 0);
    }

    // ========================================
    // 2. INVENTORY CATEGORIES
    // ========================================

    async function loadCategoryStats() {
        const { count, error } = await supabase
            .from("item_categories")
            .select("*", { count: "exact", head: true });

        if (error) {
            console.error("Category count error:", error);
            setValue("inventoryCategoryCount", "—");
            return;
        }

        setValue("inventoryCategoryCount", count ?? 0);
    }

    // ========================================
    // 3. LOW STOCK STATISTICS
    // ========================================

    async function loadLowStockStats() {
        const { data: items, error } = await supabase
            .from("items")
            .select("current_stock, minimum_stock")
            .eq("is_active", true);

        if (error) {
            console.error("Low stock error:", error);

            setValue("lowStockItems", "—");
            setValue("lowStockMeta", "—");

            return;
        }

        const lowStockCount = items.filter(
            item => item.current_stock <= item.minimum_stock
        ).length;

        const outOfStockCount = items.filter(
            item => item.current_stock <= 0
        ).length;

        setValue("lowStockItems", lowStockCount);
        setValue("lowStockMeta", outOfStockCount);
    }

    // ========================================
    // 4. REQUISITION STATISTICS
    // ========================================

    async function loadRequisitionStats() {
        const today = new Date();
        today.setHours(0, 0, 0, 0);

        const todayStart = today.toISOString();

        let pendingQuery = supabase
            .from("requisitions")
            .select("*", { count: "exact", head: true })
            .eq("status", "Pending");

        let todayQuery = supabase
            .from("requisitions")
            .select("*", { count: "exact", head: true })
            .gte("request_date", todayStart);

        // Department Staff: own requisitions
        if (currentProfile.role === "Department Staff") {
            pendingQuery = pendingQuery.eq(
                "requested_by",
                currentProfile.id
            );

            todayQuery = todayQuery.eq(
                "requested_by",
                currentProfile.id
            );
        }

        // Admin and Head Manager:
        // Records permitted by existing RLS policies.

        const [pendingResult, todayResult] =
            await Promise.all([
                pendingQuery,
                todayQuery
            ]);

        if (pendingResult.error) {
            console.error(
                "Pending requisitions error:",
                pendingResult.error
            );

            setValue("pendingRequisitions", "—");
        } else {
            setValue(
                "pendingRequisitions",
                pendingResult.count ?? 0
            );
        }

        if (todayResult.error) {
            console.error(
                "Today's requisitions error:",
                todayResult.error
            );

            setValue("requisitionMeta", "—");
        } else {
            setValue(
                "requisitionMeta",
                todayResult.count ?? 0
            );
        }
    }

    // ========================================
    // 5. DELIVERY STATISTICS
    // ========================================

async function loadDeliveryStats() {
    if (!canViewEventDeliveries()) {
        setValue("pendingDeliveries", "—");
        setValue("deliveryMeta", "No access");
        setValue("deliveryMetaLabel", "");
        return;
    }

    setValue("deliveryMetaLabel", "awaiting release");

        const [pendingResult, preparedResult] =
            await Promise.all([
                supabase
                    .from("event_deliveries")
                    .select("*", {
                        count: "exact",
                        head: true
                    })
                    .eq("delivery_status", "Pending"),

                supabase
                    .from("event_deliveries")
                    .select("*", {
                        count: "exact",
                        head: true
                    })
                    .eq("delivery_status", "Prepared")
            ]);

        if (pendingResult.error) {
            console.error(
                "Pending deliveries error:",
                pendingResult.error
            );

            setValue("pendingDeliveries", "—");
        } else {
            setValue(
                "pendingDeliveries",
                pendingResult.count ?? 0
            );
        }

        if (preparedResult.error) {
            console.error(
                "Prepared deliveries error:",
                preparedResult.error
            );

            setValue("deliveryMeta", "—");
        } else {
            setValue(
                "deliveryMeta",
                preparedResult.count ?? 0
            );
        }
    }

    // ========================================
    // LOAD ALL STATISTICS INDEPENDENTLY
    // ========================================

    const results = await Promise.allSettled([
        loadInventoryStats(),
        loadCategoryStats(),
        loadLowStockStats(),
        loadRequisitionStats(),
        loadDeliveryStats()
    ]);

    results.forEach(result => {
        if (result.status === "rejected") {
            console.error(
                "Dashboard statistics error:",
                result.reason
            );
        }
    });

    console.log("Dashboard statistics loading completed.");
}

async function loadInventoryOverview() {
    // Get all active inventory items
    const { data: items, error: itemsError } = await supabase
        .from("items")
        .select("category_id")
        .eq("is_active", true);

    // Get inventory categories
    const { data: categories, error: categoriesError } = await supabase
        .from("item_categories")
        .select("category_id, category_name");

    if (itemsError || categoriesError) {
        console.error("Inventory overview error:", {
            itemsError,
            categoriesError
        });
        return;
    }

    // Count items under each category
    const categoryCounts = {};

    categories.forEach(category => {
        categoryCounts[category.category_name] = items.filter(
            item => item.category_id === category.category_id
        ).length;
    });

    const consumables = categoryCounts["Consumable Supplies"] || 0;
    const equipment = categoryCounts["Equipment"] || 0;
    const costumes = categoryCounts["Rental Costumes"] || 0;

    const total = consumables + equipment + costumes;

    // Calculate category percentages
    const consumablesPercent = total ? consumables / total * 100 : 0;
    const equipmentPercent = total ? equipment / total * 100 : 0;
    const costumesPercent = total ? costumes / total * 100 : 0;

    // Update total
    document.getElementById("inventoryChartTotal").textContent = total.toLocaleString();

    // Update category counts
    document.getElementById("consumableCount").textContent = `${consumables} items`;
    document.getElementById("equipmentCount").textContent = `${equipment} items`;
    document.getElementById("costumeCount").textContent = `${costumes} items`;

    // Update progress bars
    document.getElementById("consumableProgress").style.width = `${consumablesPercent}%`;
    document.getElementById("equipmentProgress").style.width = `${equipmentPercent}%`;
    document.getElementById("costumeProgress").style.width = `${costumesPercent}%`;

    // Update donut chart
    const circumference = 2 * Math.PI * 43;

    const segments = [
        { id: "consumableArc", value: consumables, offset: 0 },
        { id: "equipmentArc", value: equipment, offset: consumables },
        { id: "costumeArc", value: costumes, offset: consumables + equipment }
    ];

    segments.forEach(segment => {
        const arc = document.getElementById(segment.id);
        const length = total ? (segment.value / total) * circumference : 0;
        const offset = total ? -(segment.offset / total) * circumference : 0;

        arc.setAttribute(
            "stroke-dasharray",
            `${length} ${circumference}`
        );

        arc.setAttribute("stroke-dashoffset", offset);
    });

    console.log("Inventory overview loaded!", categoryCounts);
}


async function loadRecentActivity() {
    if (!currentProfile) return;

    if (!canViewStockMovements()) {
        document.getElementById("recentActivityList").textContent =
            "Inventory activity is restricted to authorized departments.";
        return;
    }

    const { data: movements, error } = await supabase
        .from("stock_movements")
        .select(`
            movement_id,
            movement_type,
            quantity,
            movement_date,
            reference_type,
            remarks,
            items (
                item_name
            )
        `)
        .order("movement_date", { ascending: false })
        .limit(4);

    if (error) {
        console.error("Recent activity error:", error);
        document.getElementById("recentActivityList").innerHTML =
            "<p>Unable to load recent activities.</p>";
        return;
    }

    const activityList = document.getElementById("recentActivityList");

    if (!movements || movements.length === 0) {
        activityList.innerHTML = "<p>No inventory activities yet.</p>";
        return;
    }

    const activityColors = {
        "Stock In": "#8B5E3C",
        "Stock Out": "#E8A6B8",
        "Reserved": "#D4A65A",
        "Reservation Released": "#5B2633",
        "Returned": "#8B5E3C",
        "Damaged": "#B9835A",
        "Adjustment": "#5B2633"
    };

    activityList.innerHTML = movements.map((movement, index) => {
        const itemName = movement.items?.item_name || "Inventory item";
        const color = activityColors[movement.movement_type] || "#8B5E3C";

        const date = new Date(movement.movement_date);
        const timeText = date.toLocaleString();

        const quantityText = movement.quantity
            ? `${movement.quantity} units`
            : "Quantity not specified";

        const description = movement.remarks || itemName;

        return `
            <div class="timeline-item">
                ${index < movements.length - 1
                    ? '<span class="timeline-line"></span>'
                    : ''
                }
                <span class="timeline-dot" style="background-color: ${color}"></span>
                <div class="timeline-content">
                    <div class="timeline-top">
                        <p class="timeline-title">${movement.movement_type}</p>
                        <span class="timeline-time">${timeText}</span>
                    </div>
                    <p class="timeline-desc">
                        ${itemName} · ${quantityText}
                    </p>
                    <p class="timeline-desc">${description}</p>
                </div>
            </div>
        `;
    }).join("");

    console.log("Recent activities loaded!", movements);
}


async function loadRecentRequisitions() {
    const tableBody = document.getElementById("recentRequisitionsBody");

    let query = supabase
        .from("requisitions")
        .select(`
            requisition_id,
            requisition_number,
            request_date,
            status,
            requested_by,
            users (
                first_name,
                last_name
            ),
            requisition_items (
                requested_quantity,
                items (
                    item_name
                )
            )
        `)
        .order("request_date", { ascending: false })
        .limit(5);

        if (currentProfile.role === "Department Staff") {
            query = query.eq(
                "requested_by",
                currentProfile.id
            );
        }

const { data: requisitions, error } = await query;

    if (error) {
        console.error("Recent requisitions error:", error);
        tableBody.innerHTML = `
            <tr>
                <td colspan="6" style="text-align:center;">
                    Unable to load requisitions.
                </td>
            </tr>
        `;
        return;
    }

    if (!requisitions || requisitions.length === 0) {
        tableBody.innerHTML = `
            <tr>
                <td colspan="6" style="text-align:center;">
                    No requisitions found.
                </td>
            </tr>
        `;
        console.log("No requisitions available.");
        return;
    }

    const statusClasses = {
        "Pending": "status-pending",
        "Approved": "status-approved",
        "Rejected": "status-rejected",
        "For Revision": "status-in-review",
        "Fulfilled": "status-approved",
        "Cancelled": "status-rejected"
    };

    tableBody.innerHTML = requisitions.map(req => {
    const requester = req.users
        ? `${req.users.first_name} ${req.users.last_name}`
        : req.requested_by === currentProfile.id
            ? `${currentProfile.first_name} ${currentProfile.last_name}`
            : "Restricted Profile";

        const initials = requester
            .split(" ")
            .map(name => name.charAt(0))
            .join("")
            .substring(0, 2)
            .toUpperCase();

        const requestDate = new Date(req.request_date)
            .toLocaleDateString("en-PH", {
                day: "2-digit",
                month: "short",
                year: "numeric"
            });

        const itemNames = (req.requisition_items || [])
            .map(item => item.items?.item_name)
            .filter(Boolean);

        const itemText = itemNames.length > 0
            ? itemNames.slice(0, 2).join(", ")
            : "No items";

        const totalItems = (req.requisition_items || []).length;

        const statusClass =
            statusClasses[req.status] || "status-pending";

        return `
            <tr>
                <td class="req-id">${req.requisition_number}</td>
                <td>
                    <div class="requester-cell">
                        <span class="requester-avatar">${initials}</span>
                        <span class="requester-name">${requester}</span>
                    </div>
                </td>
                <td class="req-date">${requestDate}</td>
                <td class="req-items">
                    ${itemText}
                    <span class="item-badge">${totalItems}</span>
                </td>
                <td>
                    <span class="status ${statusClass}">
                        ${req.status}
                    </span>
                </td>
                <td class="req-actions">-</td>
            </tr>
        `;
    }).join("");

    console.log("Recent requisitions loaded!", requisitions);
}


async function loadNotifications() {
    if (!currentProfile) return;

    const badge = document.getElementById("notifBadge");
    const notificationList = document.getElementById("notificationList");

    if (!badge || !notificationList) return;

    notificationList.replaceChildren();
    notificationList.classList.add("notification-center");

    let notificationCount = 0;
    let hasError = false;

    const icons = {
        inventory: `
            <svg width="22" height="22" viewBox="0 0 24 24"
                fill="none" stroke="currentColor"
                stroke-width="1.7" stroke-linecap="round"
                stroke-linejoin="round">
                <path d="M12 3 3 8v8l9 5 9-5V8z"/>
                <path d="m3 8 9 5 9-5M12 13v8"/>
                <path d="m7.5 5.5 9 5"/>
            </svg>
        `,
        requisition: `
            <svg width="22" height="22" viewBox="0 0 24 24"
                fill="none" stroke="currentColor"
                stroke-width="1.7" stroke-linecap="round"
                stroke-linejoin="round">
                <rect x="5" y="4" width="14" height="17" rx="2"/>
                <rect x="9" y="2" width="6" height="4" rx="1"/>
                <path d="M9 11h6M9 15h6"/>
            </svg>
        `,
        delivery: `
            <svg width="22" height="22" viewBox="0 0 24 24"
                fill="none" stroke="currentColor"
                stroke-width="1.7" stroke-linecap="round"
                stroke-linejoin="round">
                <rect x="2" y="4" width="13" height="13" rx="1"/>
                <path d="M15 9h4l3 4v4h-7"/>
                <circle cx="6" cy="18" r="2"/>
                <circle cx="18" cy="18" r="2"/>
            </svg>
        `,
        arrow: `
            <svg width="16" height="16" viewBox="0 0 24 24"
                fill="none" stroke="currentColor"
                stroke-width="2" stroke-linecap="round"
                stroke-linejoin="round">
                <path d="m9 18 6-6-6-6"/>
            </svg>
        `,
        empty: `
            <svg width="30" height="30" viewBox="0 0 24 24"
                fill="none" stroke="currentColor"
                stroke-width="1.5" stroke-linecap="round"
                stroke-linejoin="round">
                <path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9"/>
                <path d="M10 21h4"/>
            </svg>
        `
    };

    // Notification summary

    const summary = document.createElement("div");
    summary.className = "notification-summary";

    const subtitle = document.createElement("span");
    subtitle.className = "notification-subtitle";
    subtitle.textContent = "Here's what needs your attention.";

    const totalBadge = document.createElement("span");
    totalBadge.className = "notification-total";
    totalBadge.textContent = "0 alerts";

    summary.append(subtitle, totalBadge);
    notificationList.appendChild(summary);

    // Notification card container

    const cards = document.createElement("div");
    cards.className = "notification-cards";

    notificationList.appendChild(cards);

    // Create clickable notification

    function addNotification({
        type,
        title,
        message,
        count,
        href,
        action
    }) {
        const card = document.createElement("a");

        card.className = `notification-card notification-${type}`;
        card.href = href;

        const icon = document.createElement("span");
        icon.className = "notification-icon";
        icon.innerHTML = icons[type];

        const content = document.createElement("div");
        content.className = "notification-content";

        const titleRow = document.createElement("div");
        titleRow.className = "notification-title-row";

        const titleElement = document.createElement("span");
        titleElement.className = "notification-title";
        titleElement.textContent = title;

        const countElement = document.createElement("span");
        countElement.className = "notification-count";
        countElement.textContent = count;

        titleRow.append(titleElement, countElement);

        const description = document.createElement("p");
        description.className = "notification-description";
        description.textContent = message;

        const actionElement = document.createElement("span");
        actionElement.className = "notification-action";
        actionElement.textContent = action;

        content.append(
            titleRow,
            description,
            actionElement
        );

        const arrow = document.createElement("span");
        arrow.className = "notification-arrow";
        arrow.innerHTML = icons.arrow;

        card.append(icon, content, arrow);
        cards.appendChild(card);

        notificationCount += count;
    }

    // ========================================
    // 1. INVENTORY NOTIFICATIONS
    // ========================================

    const { data: items, error: stockError } = await supabase
        .from("items")
        .select("item_name, current_stock, minimum_stock")
        .eq("is_active", true)
        .order("current_stock", { ascending: true });

    if (stockError) {
        console.error("Stock notification error:", stockError);
        hasError = true;
    } else {
        const criticalItems = (items || []).filter(
            item => item.current_stock <= item.minimum_stock
        );

        if (criticalItems.length > 0) {
            addNotification({
                type: "inventory",
                title: "Low Stock Alert",
                message: `${criticalItems.length} inventory item(s) are at or below minimum stock.`,
                count: criticalItems.length,
                href: "inventory.html",
                action: "View inventory"
            });
        }
    }

    // ========================================
    // 2. REQUISITION NOTIFICATIONS
    // ========================================

    let requisitionQuery = supabase
        .from("requisitions")
        .select("*", { count: "exact", head: true })
        .eq("status", "Pending");

    if (currentProfile.role === "Department Staff") {
        requisitionQuery = requisitionQuery.eq(
            "requested_by",
            currentProfile.id
        );
    }

    const {
        count: pendingRequests,
        error: requisitionError
    } = await requisitionQuery;

    if (requisitionError) {
        console.error(
            "Requisition notification error:",
            requisitionError
        );

        hasError = true;

    } else if (pendingRequests > 0) {
        const message =
            currentProfile.role === "Department Staff"
                ? `${pendingRequests} of your requisition(s) are awaiting review.`
                : `${pendingRequests} requisition(s) are awaiting review.`;

        addNotification({
            type: "requisition",
            title: "Pending Requisitions",
            message: message,
            count: pendingRequests,
            href: "requisitions.html",
            action: "View requisitions"
        });
    }

    // ========================================
    // 3. DELIVERY NOTIFICATIONS
    // ========================================

    if (canViewEventDeliveries()) {
        const {
            count: pendingDeliveries,
            error: deliveryError
        } = await supabase
            .from("event_deliveries")
            .select("*", { count: "exact", head: true })
            .eq("delivery_status", "Pending");

        if (deliveryError) {
            console.error(
                "Delivery notification error:",
                deliveryError
            );

            hasError = true;

        } else if (pendingDeliveries > 0) {
            addNotification({
                type: "delivery",
                title: "Pending Deliveries",
                message: `${pendingDeliveries} delivery(ies) are pending preparation.`,
                count: pendingDeliveries,
                href: "delivery.html",
                action: "View deliveries"
            });
        }
    }

    // ========================================
    // 4. UPDATE NOTIFICATION BADGE
    // ========================================

    badge.textContent = notificationCount > 99
        ? "99+"
        : notificationCount;

    badge.style.display =
        notificationCount > 0 ? "flex" : "none";

    totalBadge.textContent =
        `${notificationCount} ${notificationCount === 1 ? "alert" : "alerts"}`;

    // ========================================
    // 5. EMPTY STATE
    // ========================================

    if (notificationCount === 0 && !hasError) {
        const emptyState = document.createElement("div");
        emptyState.className = "notification-empty";

        const emptyIcon = document.createElement("div");
        emptyIcon.className = "notification-empty-icon";
        emptyIcon.innerHTML = icons.empty;

        const emptyTitle = document.createElement("h4");
        emptyTitle.textContent = "You're all caught up!";

        const emptyMessage = document.createElement("p");
        emptyMessage.textContent =
            "There are no new alerts at the moment.";

        emptyState.append(
            emptyIcon,
            emptyTitle,
            emptyMessage
        );

        cards.appendChild(emptyState);
    }

    // ========================================
    // 6. ERROR STATE
    // ========================================

    if (hasError) {
        const errorMessage = document.createElement("p");
        errorMessage.className = "notification-error";
        errorMessage.textContent =
            "Some notifications could not be loaded.";

        cards.appendChild(errorMessage);
    }

    // ========================================
    // 7. NOTIFICATION FOOTER
    // ========================================

    const footer = document.createElement("div");
    footer.className = "notification-footer";

    footer.textContent =
        "Showing alerts relevant to your account";

    notificationList.appendChild(footer);

    console.log("Interactive notifications loaded!");
}


// ========================================
// PERMISSION-AWARE GLOBAL SEARCH
// ========================================

let searchVersion = 0;

const searchIcons = {
    Inventory: `
        <path d="M12 3 3 8v8l9 5 9-5V8z"/>
        <path d="m3 8 9 5 9-5M12 13v8"/>
    `,
    Requisition: `
        <rect x="5" y="4" width="14" height="17" rx="2"/>
        <path d="M9 3h6v4H9zM9 12h6M9 16h6"/>
    `,
    Purchasing: `
        <circle cx="9" cy="21" r="1"/>
        <circle cx="19" cy="21" r="1"/>
        <path d="M2 3h3l3 13h12l2-10H6"/>
    `,
    Supplier: `
        <path d="M3 9 5 3h14l2 6"/>
        <path d="M3 9v12h18V9M9 21v-7h6v7"/>
        <path d="M3 9h18"/>
    `,
    Delivery: `
        <rect x="2" y="4" width="13" height="13" rx="1"/>
        <path d="M15 9h4l3 4v4h-7"/>
        <circle cx="6" cy="18" r="2"/>
        <circle cx="18" cy="18" r="2"/>
    `,
    Event: `
        <rect x="3" y="5" width="18" height="16" rx="2"/>
        <path d="M16 3v4M8 3v4M3 10h18"/>
    `,
    User: `
        <circle cx="12" cy="8" r="4"/>
        <path d="M4 21v-2a8 8 0 0 1 16 0v2"/>
    `
};

function createSearchIcon(category) {
    const icon = document.createElement("span");

    icon.className =
        `global-result-icon icon-${category.toLowerCase()}`;

    icon.innerHTML = `
        <svg width="20" height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.7"
            stroke-linecap="round"
            stroke-linejoin="round">
            ${searchIcons[category] || ""}
        </svg>
    `;

    return icon;
}

async function searchEverything(searchTerm) {
    const version = ++searchVersion;

    const resultsContainer =
        document.getElementById("globalSearchResults");

    const term = searchTerm.trim();

    resultsContainer.replaceChildren();

    if (!currentProfile || term.length < 2) {
        resultsContainer.classList.add("hidden");
        return;
    }

    resultsContainer.classList.remove("hidden");
    resultsContainer.classList.add("global-search-panel");

    const loading = document.createElement("div");

    loading.className = "global-search-state";
    loading.textContent = "Searching...";

    resultsContainer.appendChild(loading);

    const pattern = `%${term}%`;
    const tasks = [];

    // ========================================
    // HELPER: REGISTER SEARCH QUERY
    // ========================================

    function addSearch(category, query, mapper) {
        tasks.push(
            Promise.resolve(query)
                .then(({ data, error }) => {
                    if (error) {
                        console.error(
                            `${category} search error:`,
                            error
                        );

                        return {
                            failed: true,
                            results: []
                        };
                    }

                    return {
                        failed: false,
                        results: (data || []).map(mapper)
                    };
                })
                .catch(error => {
                    console.error(
                        `${category} search error:`,
                        error
                    );

                    return {
                        failed: true,
                        results: []
                    };
                })
        );
    }

    // ========================================
    // 1. INVENTORY SEARCH
    // ========================================

    addSearch(
        "Inventory",
        supabase
            .from("items")
            .select("item_id, item_name")
            .eq("is_active", true)
            .ilike("item_name", pattern)
            .limit(5),
        item => ({
            id: item.item_id,
            category: "Inventory",
            title: item.item_name,
            description: "Inventory item",
            href: "inventory.html"
        })
    );

    // ========================================
    // 2. REQUISITION SEARCH
    // ========================================

    function requisitionSearch(column) {
        let query = supabase
            .from("requisitions")
            .select(`
                requisition_id,
                requisition_number,
                purpose,
                status
            `)
            .ilike(column, pattern)
            .limit(5);

        if (currentProfile.role === "Department Staff") {
            query = query.eq(
                "requested_by",
                currentProfile.id
            );
        }

        return query;
    }

    function mapRequisition(request) {
        return {
            id: request.requisition_id,
            category: "Requisition",
            title: request.requisition_number ||
                `Requisition #${request.requisition_id}`,
            description: request.purpose || request.status,
            href: "requisitions.html"
        };
    }

    addSearch(
        "Requisition",
        requisitionSearch("requisition_number"),
        mapRequisition
    );

    addSearch(
        "Requisition",
        requisitionSearch("purpose"),
        mapRequisition
    );

    // ========================================
    // 3. PURCHASE ORDER SEARCH
    // ========================================

    if (canViewPurchaseOrders()) {
        addSearch(
            "Purchasing",
            supabase
                .from("purchase_orders")
                .select("po_id, po_number")
                .ilike("po_number", pattern)
                .limit(5),
            po => ({
                id: po.po_id,
                category: "Purchasing",
                title: po.po_number,
                description: "Purchase order",
                href: "purchasing.html"
            })
        );
    }

    // ========================================
    // 4. SUPPLIER SEARCH
    // ========================================

    if (canViewSuppliers()) {
        addSearch(
            "Supplier",
            supabase
                .from("suppliers")
                .select("supplier_id, supplier_name")
                .ilike("supplier_name", pattern)
                .limit(5),
            supplier => ({
                id: supplier.supplier_id,
                category: "Supplier",
                title: supplier.supplier_name,
                description: "Supplier",
                href: canAccessModule(
                    currentProfile,
                    "purchasing"
                )
                    ? "purchasing.html"
                    : null
            })
        );
    }

    // ========================================
    // 5. DELIVERY SEARCH
    // ========================================

    if (canViewEventDeliveries()) {
        addSearch(
            "Delivery",
            supabase
                .from("event_deliveries")
                .select("delivery_id, delivery_number")
                .ilike("delivery_number", pattern)
                .limit(5),
            delivery => ({
                id: delivery.delivery_id,
                category: "Delivery",
                title: delivery.delivery_number,
                description: "Event delivery",
                href: "delivery.html"
            })
        );
    }

    // ========================================
    // 6. EVENT SEARCH
    // ========================================

    if (canViewEvents()) {
        addSearch(
            "Event",
            supabase
                .from("events")
                .select("event_id, event_name")
                .ilike("event_name", pattern)
                .limit(5),
            event => ({
                id: event.event_id,
                category: "Event",
                title: event.event_name,
                description: "Event record",
                href: "delivery.html"
            })
        );
    }

    // ========================================
    // 7. USER SEARCH — ADMIN ONLY
    // ========================================

    if (canViewUserDirectory()) {
        const userColumns = [
            "first_name",
            "last_name",
            "email",
            "role",
            "department"
        ];

        userColumns.forEach(column => {
            addSearch(
                "User",
                supabase
                    .from("users")
                    .select(`
                        id,
                        first_name,
                        last_name,
                        email,
                        role,
                        department
                    `)
                    .ilike(column, pattern)
                    .limit(5),
                user => ({
                    id: user.id,
                    category: "User",
                    title:
                        `${user.first_name} ${user.last_name}`,
                    description: user.department
                        ? `${user.role} · ${user.department}`
                        : user.role,
                    href: "users.html"
                })
            );
        });
    }

    // ========================================
    // 8. LOAD RESULTS
    // ========================================

    const responses = await Promise.all(tasks);

    // Ignore outdated search responses

    if (version !== searchVersion) return;

    resultsContainer.replaceChildren();

    const hasError = responses.some(
        response => response.failed
    );

    const uniqueResults = new Map();

    responses.forEach(response => {
        response.results.forEach(result => {
            const key =
                `${result.category}-${result.id}`;

            uniqueResults.set(key, result);
        });
    });

    const results = [...uniqueResults.values()];

    // ========================================
    // 9. EMPTY STATE
    // ========================================

    if (results.length === 0) {
        const empty = document.createElement("div");

        empty.className = "global-search-state";

        empty.textContent = hasError
            ? "Search could not be completed."
            : `No matching records for "${term}".`;

        resultsContainer.appendChild(empty);
        return;
    }

    // ========================================
    // 10. SEARCH HEADER
    // ========================================

    const header = document.createElement("div");
    header.className = "global-search-header";

    const heading = document.createElement("span");
    heading.textContent = "Search results";

    const count = document.createElement("span");
    count.className = "global-search-count";

    count.textContent = results.length > 15
        ? `Showing 15 of ${results.length}`
        : `${results.length} ${
            results.length === 1 ? "match" : "matches"
        }`;

    header.append(heading, count);
    resultsContainer.appendChild(header);

    // ========================================
    // 11. DISPLAY SEARCH RESULTS
    // ========================================

    const list = document.createElement("div");
    list.className = "global-search-list";

    results.slice(0, 15).forEach(result => {
        const row = document.createElement(
            result.href ? "a" : "div"
        );

        row.className = "global-search-result";

        if (result.href) {
            row.href = result.href;
        }

        const icon = createSearchIcon(result.category);

        const content = document.createElement("div");
        content.className = "global-result-content";

        const title = document.createElement("strong");
        title.className = "global-result-title";
        title.textContent = result.title;

        const description = document.createElement("span");

        description.className =
            "global-result-description";

        description.textContent = result.description;

        const category = document.createElement("span");
        category.className = "global-result-category";
        category.textContent = result.category;

        content.append(title, description, category);

        row.append(icon, content);

        if (result.href) {
            const arrow = document.createElement("span");

            arrow.className = "global-result-arrow";

            arrow.innerHTML = `
                <svg width="16" height="16"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="2">
                    <path d="m9 18 6-6-6-6"/>
                </svg>
            `;

            row.appendChild(arrow);
        }

        list.appendChild(row);
    });

    resultsContainer.appendChild(list);

    // ========================================
    // 12. SEARCH FOOTER
    // ========================================

    const footer = document.createElement("div");

    footer.className = "global-search-footer";

    footer.textContent = hasError
        ? "Some search categories could not be loaded."
        : "Showing results available to your account";

    resultsContainer.appendChild(footer);
}

// ========================================
// GLOBAL SEARCH EVENT LISTENERS
// ========================================

const globalSearch =
    document.getElementById("globalSearch");

const globalSearchResults =
    document.getElementById("globalSearchResults");

let searchTimer;

globalSearch.addEventListener("input", () => {
    clearTimeout(searchTimer);

    // Invalidate any ongoing search

    searchVersion++;

    const term = globalSearch.value.trim();

    globalSearchResults.replaceChildren();

    if (term.length < 2) {
        globalSearchResults.classList.add("hidden");
        return;
    }

    searchTimer = setTimeout(() => {
        searchEverything(term);
    }, 300);
});

// Close search when clicking outside

document.addEventListener("click", event => {
    if (
        !globalSearch.contains(event.target) &&
        !globalSearchResults.contains(event.target)
    ) {
        clearTimeout(searchTimer);
        searchVersion++;
        globalSearchResults.classList.add("hidden");
    }
});

// Reopen search when focusing the input

globalSearch.addEventListener("focus", () => {
    if (globalSearch.value.trim().length >= 2) {
        searchEverything(globalSearch.value);
    }
});

// Keyboard shortcuts

document.addEventListener("keydown", event => {
    if (event.key === "Escape") {
        clearTimeout(searchTimer);
        searchVersion++;
        globalSearchResults.classList.add("hidden");
        globalSearch.blur();
    }

    if (
        (event.ctrlKey || event.metaKey) &&
        event.key.toLowerCase() === "k"
    ) {
        event.preventDefault();
        globalSearch.focus();
    }
});


protectDashboard().then(isAuthorized => {
    if (isAuthorized) {
        loadDashboardStats();
        loadInventoryOverview();
        loadRecentActivity();
        loadRecentRequisitions();
        loadNotifications();
    }
});

// Display current date
const pageDate = document.getElementById("pageDate");

if (pageDate) {
    pageDate.textContent = new Date().toLocaleDateString("en-US", {
        weekday: "long",
        year: "numeric",
        month: "long",
        day: "numeric"
    });
}