import { supabase } from "./supabaseClient.js";

// ==========================================
// 1. PAGE DATA
// ==========================================

let currentUser = null;
let currentProfile = null;

let requisitionRecords = [];
let inventoryItems = [];
let userRecords = [];

let currentPage = 1;
const rowsPerPage = 8;

// NEW: Tracks whether the modal is editing an existing requisition.
let editingRequisitionId = null;

// ==========================================
// 2. HELPER FUNCTIONS
// ==========================================

function getElement(id) {
    return document.getElementById(id);
}

function showMessage(message) {
    alert(message);
}

function formatDate(date) {
    if (!date) return "N/A";

    return new Date(date).toLocaleDateString("en-PH", {
        year: "numeric",
        month: "short",
        day: "numeric"
    });
}

function escapeHTML(value) {
    return String(value ?? "").replace(/[&<>"']/g, character => {
        const entities = {
            "&": "&amp;",
            "<": "&lt;",
            ">": "&gt;",
            '"': "&quot;",
            "'": "&#039;"
        };

        return entities[character];
    });
}

function getFullName(user) {
    if (!user) return "Unknown User";

    return `${user.first_name || ""} ${user.last_name || ""}`.trim()
        || "Unknown User";
}

function getStatusClass(status) {
    return String(status || "Pending")
        .toLowerCase()
        .replace(/\s+/g, "-");
}

function getAvailableStock(item) {
    return Math.max(
        0,
        Number(item.current_stock || 0) -
        Number(item.reserved_stock || 0)
    );
}

// ==========================================
// 3. INITIALIZE THE PAGE
// ==========================================

async function initializePage() {
    try {
        const {
            data: { user },
            error
        } = await supabase.auth.getUser();

        if (error || !user) {
            window.location.href = "../index.html";
            return;
        }

        currentUser = user;

        const { data: profile, error: profileError } = await supabase
            .from("users")
            .select("first_name, last_name, role, department")
            .eq("id", user.id)
            .single();

        if (profileError) throw profileError;

        currentProfile = profile;

        const manageThresholdsBtn = document.getElementById("manageBulkThresholdsBtn");

        if (manageThresholdsBtn) {
            manageThresholdsBtn.hidden =
                currentProfile.role?.toLowerCase() !== "admin";
        }

        if (getElement("userName")) {
            getElement("userName").textContent = getFullName(profile);
        }

        if (getElement("userRole")) {
            getElement("userRole").textContent = profile.role || "";
        }

        if (getElement("pageDate")) {
            getElement("pageDate").textContent =
                new Date().toLocaleDateString("en-PH", {
                    year: "numeric",
                    month: "long",
                    day: "numeric"
                });
        }

        await Promise.all([
            loadRequisitions(),
            loadInventoryItems()
        ]);

    } catch (error) {
        console.error("Page initialization error:", error);
        showMessage("Unable to initialize the requisition page.");
    }
}

// ==========================================
// 4. LOAD REQUISITIONS
// ==========================================

async function loadRequisitions() {
    try {
        // PITAKE REQUISITION SCOPE V1

        if (!currentUser || !currentProfile) {
            throw new Error("Invalid user session.");
        }

        const role = currentProfile.role;
        const department = currentProfile.department;

        let query = supabase
            .from("requisitions")
            .select("*");

        if (role === "Department Staff") {

            query = query.eq(
                "requested_by",
                currentUser.id
            );

        } else if (role === "Head Manager") {

            if (!department) {
                throw new Error("Invalid department.");
            }

            const { data: members, error: memberError } =
                await supabase
                    .from("users")
                    .select("id")
                    .eq("department", department);

            if (memberError) throw memberError;

            const memberIds = [
                ...new Set([
                    currentUser.id,
                    ...(members || []).map(member => member.id)
                ])
            ];

            query = query.in(
                "requested_by",
                memberIds
            );

        } else if (role !== "Admin") {

            throw new Error("Unauthorized account role.");

        }

        const { data, error } = await query
            .order("request_date", { ascending: false });

        if (error) throw error;

        requisitionRecords = data || [];

        const title = document.querySelector(
            ".requisition-table-header .panel-title"
        );

        const subtitle = document.querySelector(
            ".requisition-table-header .panel-subtitle"
        );

        if (title) {
            title.textContent =
                role === "Admin"
                    ? "All Requisitions"
                    : role === "Head Manager"
                        ? "Department Requisitions"
                        : "My Requisitions";
        }

        if (subtitle) {
            subtitle.textContent =
                role === "Admin"
                    ? "View and track all supply requests."
                    : role === "Head Manager"
                        ? "View and track requests from your department."
                        : "View and track your submitted supply requests.";
        }

        await loadRequesterInformation();

        updateRequisitionStatistics();

        await displayRequisitionRecords();

    } catch (error) {
        requisitionRecords = [];
        userRecords = [];

        updateRequisitionStatistics();
        await displayRequisitionRecords();

        console.error("Requisition loading error:", error);
        showMessage("Unable to load requisitions.");
    }
}
// ==========================================
// 5. LOAD REQUESTER INFORMATION
// ==========================================

async function loadRequesterInformation() {
    const requesterIds = [
        ...new Set(
            requisitionRecords
                .map(record => record.requested_by)
                .filter(Boolean)
        )
    ];

    if (requesterIds.length === 0) {
        userRecords = [];
        return;
    }

    const { data, error } = await supabase
        .from("users")
        .select("id, first_name, last_name, department")
        .in("id", requesterIds);

    if (error) throw error;

    userRecords = data || [];

    console.log("REQUESTER IDS:", requesterIds);
    console.log("LOADED USER RECORDS:", userRecords);
    console.log("NUMBER OF USER RECORDS:", userRecords.length);
}

function getRequester(userId) {
    return userRecords.find(user => user.id === userId);
}

// ==========================================
// 6. DISPLAY REQUISITION TABLE
// ==========================================

async function displayRequisitionRecords() {
    const tableBody = getElement("requisitionTableBody");

    if (!tableBody) return;

    let filteredRecords = [...requisitionRecords];

    const searchValue =
        getElement("searchInput")?.value.trim().toLowerCase() || "";

    const statusValue =
        getElement("statusFilter")?.value || "";

    const dateValue =
        getElement("dateFilter")?.value || "";

    // SEARCH FILTER
    if (searchValue) {
        filteredRecords = filteredRecords.filter(record => {
            const requester = getRequester(record.requested_by);

            const requesterName = getFullName(requester).toLowerCase();

            return (
                String(record.requisition_number || "")
                    .toLowerCase().includes(searchValue) ||

                requesterName.includes(searchValue) ||

                String(record.purpose || "")
                    .toLowerCase().includes(searchValue)
            );
        });
    }

    // STATUS FILTER
    if (statusValue) {
        filteredRecords = filteredRecords.filter(
            record => record.status === statusValue
        );
    }

    // DATE FILTER
    if (dateValue) {
        filteredRecords = filteredRecords.filter(record => {
            if (!record.request_date) return false;

            const requestDate = new Date(record.request_date)
                .toLocaleDateString("en-CA");

            return requestDate === dateValue;
        });
    }

    // PAGINATION
    const totalPages = Math.max(
        1,
        Math.ceil(filteredRecords.length / rowsPerPage)
    );

    if (currentPage > totalPages) {
        currentPage = totalPages;
    }

    const startIndex = (currentPage - 1) * rowsPerPage;

    const displayedRecords = filteredRecords.slice(
        startIndex,
        startIndex + rowsPerPage
    );

    if (displayedRecords.length === 0) {
        tableBody.innerHTML = `
            <tr>
                <td colspan="8">
                    No requisition records found.
                </td>
            </tr>
        `;

        updatePagination(filteredRecords.length, totalPages);
        return;
    }

    tableBody.innerHTML = `
        <tr>
            <td colspan="8">Loading requisition records...</td>
        </tr>
    `;

    try {
        const itemSummaryMap =
            await loadRequisitionItemSummary(displayedRecords);

        tableBody.innerHTML = displayedRecords.map(record => {
            const requester = getRequester(record.requested_by);

            const requesterName = getFullName(requester);

            const itemSummary =
                itemSummaryMap[record.requisition_id] || {
                    itemCount: 0,
                    totalQuantity: 0
                };

            const status = record.status || "Pending";

            return `
                <tr>
                    <td>
                        ${escapeHTML(record.requisition_number || "N/A")}
                    </td>

                    <td>
                        ${escapeHTML(requesterName)}
                    </td>

                    <td>
                        ${formatDate(record.request_date)}
                    </td>

                    <td>
                        ${itemSummary.itemCount}
                    </td>

                    <td>
                        ${itemSummary.totalQuantity}
                    </td>

                    <td>
                        ${escapeHTML(record.purpose || "N/A")}
                    </td>

                    <td>
                        <span class="status-badge status-${getStatusClass(status)}">
                            ${escapeHTML(status)}
                        </span>
                    </td>

                    <td>
                        <button
                            type="button"
                            class="view-requisition-btn"
                            data-view-id="${escapeHTML(record.requisition_id)}"
                            title="View requisition details"
                            aria-label="View requisition details"
                        >
                            <svg
                                xmlns="http://www.w3.org/2000/svg"
                                width="18"
                                height="18"
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="currentColor"
                                stroke-width="1.8"
                                stroke-linecap="round"
                                stroke-linejoin="round"
                                aria-hidden="true"
                            >
                                <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7-10-7-10-7Z"/>
                                <circle cx="12" cy="12" r="3"/>
                            </svg>
                        </button>
                    </td>
                </tr>
            `;
        }).join("");

    } catch (error) {
        console.error("Item summary loading error:", error);

        tableBody.innerHTML = `
            <tr>
                <td colspan="8">
                    Unable to display requisition records.
                </td>
            </tr>
        `;
    }

    updatePagination(filteredRecords.length, totalPages);
}

// ==========================================
// 7. LOAD REQUISITION ITEM SUMMARY
// ==========================================

async function loadRequisitionItemSummary(records) {
    const requisitionIds = records.map(
        record => record.requisition_id
    );

    const itemSummaryMap = {};

    if (requisitionIds.length === 0) {
        return itemSummaryMap;
    }

    const { data, error } = await supabase
        .from("requisition_items")
        .select("requisition_id, requested_quantity")
        .in("requisition_id", requisitionIds);

    if (error) throw error;

    (data || []).forEach(item => {
        const requisitionId = item.requisition_id;

        if (!itemSummaryMap[requisitionId]) {
            itemSummaryMap[requisitionId] = {
                itemCount: 0,
                totalQuantity: 0
            };
        }

        itemSummaryMap[requisitionId].itemCount++;

        itemSummaryMap[requisitionId].totalQuantity +=
            Number(item.requested_quantity || 0);
    });

    return itemSummaryMap;
}

// ==========================================
// 8. UPDATE REQUISITION STATISTICS
// ==========================================

function updateRequisitionStatistics() {
    const total = requisitionRecords.length;

    const pending = requisitionRecords.filter(
        record => record.status === "Pending"
    ).length;

    const approved = requisitionRecords.filter(
        record => record.status === "Approved"
    ).length;

    const rejected = requisitionRecords.filter(
        record => record.status === "Rejected"
    ).length;

    if (getElement("totalRequests")) {
        getElement("totalRequests").textContent = total;
    }

    if (getElement("pendingRequests")) {
        getElement("pendingRequests").textContent = pending;
    }

    if (getElement("approvedRequests")) {
        getElement("approvedRequests").textContent = approved;
    }

    if (getElement("rejectedRequests")) {
        getElement("rejectedRequests").textContent = rejected;
    }
}

// ==========================================
// 9. UPDATE PAGINATION
// ==========================================

function updatePagination(totalRecords, totalPages) {
    if (getElement("pageNumberText")) {
        getElement("pageNumberText").textContent =
            `${currentPage} / ${totalPages}`;
    }

    if (getElement("rowCountText")) {
        getElement("rowCountText").textContent =
            `Showing ${
                totalRecords === 0
                    ? 0
                    : (currentPage - 1) * rowsPerPage + 1
            }-${Math.min(currentPage * rowsPerPage, totalRecords)} of ${totalRecords}`;
    }

    if (getElement("previousPageBtn")) {
        getElement("previousPageBtn").disabled = currentPage <= 1;
    }

    if (getElement("nextPageBtn")) {
        getElement("nextPageBtn").disabled = currentPage >= totalPages;
    }
}

function previousPage() {
    if (currentPage > 1) {
        currentPage--;
        displayRequisitionRecords();
    }
}

function nextPage() {
    currentPage++;
    displayRequisitionRecords();
}

// ==========================================
// 10. LOAD INVENTORY ITEMS
// ==========================================

async function loadInventoryItems() {
    try {
        const { data, error } = await supabase
            .from("items")
            .select(`
                item_id,
                item_name,
                unit,
                current_stock,
                reserved_stock,
                bulk_threshold,
                is_active
            `)
            .eq("is_active", true)
            .order("item_name");

        if (error) throw error;

        inventoryItems = data || [];

    } catch (error) {
        console.error("Inventory item loading error:", error);
        showMessage("Unable to load inventory items.");
    }
}


// ==========================================
// BULK THRESHOLD MODAL
// ==========================================

async function openBulkThresholdModal() {
    if (currentProfile?.role?.toLowerCase() !== "admin") {
        showMessage("Only Admins can manage bulk thresholds.");
        return;
    }

    const modal = document.getElementById("bulkThresholdModal");
    const thresholdList = document.getElementById("bulkThresholdList");

    modal.classList.remove("hidden");
    modal.setAttribute("aria-hidden", "false");

    thresholdList.innerHTML = "<p>Loading inventory items...</p>";

    await loadInventoryItems();

    if (!inventoryItems.length) {
        thresholdList.innerHTML = "<p>No active inventory items found.</p>";
        return;
    }

    thresholdList.innerHTML = inventoryItems.map(item => `
        <div class="threshold-item-row">
            <div class="threshold-item-info">
                <strong>${escapeHTML(item.item_name)}</strong>
                <small>${escapeHTML(item.unit || "")}</small>
            </div>

            <div class="threshold-input-group">
                <label for="threshold-${item.item_id}">Bulk threshold</label>
                <input
                    type="number"
                    id="threshold-${item.item_id}"
                    class="bulk-threshold-input"
                    data-item-id="${item.item_id}"
                    min="1"
                    step="1"
                    value="${item.bulk_threshold}"
                >
            </div>
        </div>
    `).join("");
}

function closeBulkThresholdModal() {
    const modal = document.getElementById("bulkThresholdModal");

    modal.classList.add("hidden");
    modal.setAttribute("aria-hidden", "true");
}

async function saveBulkThresholds() {
    if (currentProfile?.role?.toLowerCase() !== "admin") {
        showMessage("Only Admins can manage bulk thresholds.");
        return;
    }

    const inputs = document.querySelectorAll(".bulk-threshold-input");

    if (!inputs.length) {
        showMessage("No inventory thresholds found.");
        return;
    }

    const updates = [];

    for (const input of inputs) {
        const itemId = Number(input.dataset.itemId);
        const threshold = Number(input.value);

        if (!Number.isInteger(threshold) || threshold < 1) {
            showMessage("All thresholds must be whole numbers greater than 0.");
            input.focus();
            return;
        }

        updates.push({ itemId, threshold });
    }

    const saveButton = document.getElementById("saveBulkThresholds");
    saveButton.disabled = true;
    saveButton.textContent = "Saving...";

    try {
        for (const item of updates) {
            const { error } = await supabase
                .from("items")
                .update({ bulk_threshold: item.threshold })
                .eq("item_id", item.itemId);

            if (error) throw error;
        }

        await loadInventoryItems();

        showMessage("Bulk thresholds updated successfully.");
        closeBulkThresholdModal();

    } catch (error) {
        console.error("Bulk threshold save error:", error);
        showMessage("Unable to save bulk thresholds. Please try again.");

    } finally {
        saveButton.disabled = false;
        saveButton.textContent = "Save Changes";
    }
}

// ==========================================
// 11. OPEN AND CLOSE REQUISITION MODAL
// ==========================================

// NEW: Changes the modal title and submit button depending
// on whether the user is creating or editing a requisition.

function setRequisitionModalMode(isEditing) {
    const modal = getElement("requisitionModal");

    if (!modal) return;

    const heading = modal.querySelector(
        ".modal-header h2, .modal-header h3, .modal-title, h2, h3"
    );

    const submitButton = modal.querySelector(
        '#requisitionForm button[type="submit"], #requisitionForm input[type="submit"]'
    );

    if (heading) {
        heading.textContent = isEditing
            ? "Edit Requisition"
            : "Create Requisition";
    }

    if (submitButton) {
        submitButton.textContent = isEditing
            ? "Save Changes"
            : "Submit Request";
    }
}

function openRequisitionModal() {
    const modal = getElement("requisitionModal");

    if (!modal) return;

    // Reset editing mode when creating a new requisition.
    editingRequisitionId = null;

    const form = getElement("requisitionForm");

    if (form) form.reset();

    const container = getElement("requisitionItemsContainer");

    if (container) container.innerHTML = "";

    setRequisitionModalMode(false);

    addRequisitionItemRow();
    updateRequisitionClassification();

    modal.classList.remove("hidden");
}

function closeRequisitionModal() {
    const modal = getElement("requisitionModal");

    if (modal) {
        modal.classList.add("hidden");
    }

    // Clear editing mode when the modal closes.
    editingRequisitionId = null;

    setRequisitionModalMode(false);
}

// ==========================================
// 12. ADD REQUISITION ITEM ROW
// ==========================================

// UPDATED: Supports preselected inventory items and quantities
// when opening an existing requisition for editing.


// ==========================================
// 12. ADD REQUISITION ITEM ROW
// ==========================================

// Creates a styled requisition item card.
// Supports preselected items and quantities during editing.
function updateRequisitionClassification() {
    const container = getElement("requisitionItemsContainer");
    const classificationBadge = getElement("requisitionClassification");

    if (!container || !classificationBadge) return;

    const rows = container.querySelectorAll(".requisition-item-row");

    let isBulk = false;
    let hasSelectedItems = false;

    rows.forEach(row => {
        const itemId = row.querySelector(
            ".requisition-item-select"
        )?.value;

        const quantity = Number(
            row.querySelector(".requisition-item-quantity")?.value
        );

        if (!itemId || !Number.isInteger(quantity) || quantity < 1) {
            return;
        }

        hasSelectedItems = true;

        const inventoryItem = inventoryItems.find(
            item => String(item.item_id) === String(itemId)
        );

        if (
            inventoryItem &&
            quantity >= Number(inventoryItem.bulk_threshold)
        ) {
            isBulk = true;
        }
    });

    classificationBadge.classList.remove("bulk", "regular");

    if (!hasSelectedItems) {
        classificationBadge.textContent = "Select items to classify";
        classificationBadge.classList.add("regular");
        return;
    }

    if (isBulk) {
        classificationBadge.textContent = "Bulk Request";
        classificationBadge.classList.add("bulk");
    } else {
        classificationBadge.textContent = "Regular Request";
        classificationBadge.classList.add("regular");
    }
}

function addRequisitionItemRow(
    selectedItemId = "",
    requestedQuantity = ""
) {
    const container = getElement("requisitionItemsContainer");

    if (!container) return;

    if (inventoryItems.length === 0) {
        showMessage("No active inventory items are available.");
        return;
    }

    const itemOptions = inventoryItems.map(item => {
        const availableStock = getAvailableStock(item);

        const isSelected =
            String(item.item_id) === String(selectedItemId);

        return `
            <option
                value="${escapeHTML(item.item_id)}"
                ${isSelected ? "selected" : ""}
            >
                ${escapeHTML(item.item_name)}
                (${availableStock} ${escapeHTML(item.unit || "")} available)
            </option>
        `;
    }).join("");

    const row = document.createElement("div");

    row.className = "requisition-item-row";

    row.innerHTML = `
        <div class="requisition-item-card-header">
            <span class="requisition-item-number"></span>

            <button
                type="button"
                class="remove-item-btn"
                aria-label="Remove item"
                title="Remove this item"
            >
                &times;
            </button>
        </div>

        <div class="requisition-item-fields">

            <div class="form-group">
                <label>Inventory Item</label>

                <select class="requisition-item-select" required>
                    <option value="">Select an item</option>
                    ${itemOptions}
                </select>
            </div>

            <div class="form-group">
                <label>Requested Quantity</label>

                <input
                    type="number"
                    class="requisition-item-quantity"
                    min="1"
                    step="1"
                    placeholder="Enter quantity"
                    value="${escapeHTML(requestedQuantity)}"
                    required
                >
            </div>

        </div>
    `;

    container.appendChild(row);

    // Update item numbering
    function updateItemNumbers() {
        const rows = container.querySelectorAll(
            ".requisition-item-row"
        );

        rows.forEach((itemRow, index) => {
            const number = itemRow.querySelector(
                ".requisition-item-number"
            );

            if (number) {
                number.textContent =
                    `ITEM ${String(index + 1).padStart(2, "0")}`;
            }
        });
    }

    updateItemNumbers();

    // Update classification when the selected item or quantity changes.
    const itemSelect = row.querySelector(".requisition-item-select");
    const quantityInput = row.querySelector(".requisition-item-quantity");

    itemSelect.addEventListener("change", updateRequisitionClassification);
    quantityInput.addEventListener("input", updateRequisitionClassification);

    // Prevent removing the last remaining item row.
    row.querySelector(".remove-item-btn").addEventListener(
        "click",
        () => {
            const rows = container.querySelectorAll(
                ".requisition-item-row"
            );

            if (rows.length <= 1) {
                showMessage(
                    "A requisition must have at least one inventory item."
                );
                return;
            }

            row.remove();
            updateItemNumbers();
            updateRequisitionClassification();
        }
    );
}


// ==========================================
// 13. REQUISITION FORM SUBMISSION
// ==========================================

// UPDATED:
// - New requisitions still use submit_requisition.
// - Existing Pending requisitions use update_requisition.


async function handleRequisitionSubmission(event) {
    event.preventDefault();

    const form = event.target;
    const submitButton = event.submitter;

    if (!currentUser) {
        showMessage("Your session has expired. Please log in again.");
        return;
    }

    const purpose =
        getElement("requisitionPurpose")?.value.trim();

    const itemRows = document.querySelectorAll(
        ".requisition-item-row"
    );

    if (!purpose) {
        showMessage("Please provide the purpose of your requisition.");
        return;
    }

    if (itemRows.length === 0) {
        showMessage("Please add at least one inventory item.");
        return;
    }

    const requestedItems = [];
    const selectedItemIds = new Set();

    for (const row of itemRows) {
        const itemId = row.querySelector(
            ".requisition-item-select"
        )?.value;

        const quantity = Number(
            row.querySelector(".requisition-item-quantity")?.value
        );

        if (!itemId || !Number.isInteger(quantity) || quantity < 1) {
            showMessage(
                "Please select an item and enter a valid quantity."
            );
            return;
        }

        if (selectedItemIds.has(itemId)) {
            showMessage(
                "You have selected the same inventory item more than once."
            );
            return;
        }

        selectedItemIds.add(itemId);

        requestedItems.push({
            item_id: Number(itemId),
            quantity: quantity
        });
    }

    try {
        if (submitButton) {
            submitButton.disabled = true;
        }

        let result;
        let successMessage = "";

        // EDIT EXISTING REQUISITION
        if (editingRequisitionId !== null) {
            const editItems = requestedItems.map((item) => ({
                item_id: Number(item.item_id),
                quantity: Number(item.quantity)
            }));

            result = await supabase.rpc(
                "update_requisition",
                {
                    p_requisition_id: editingRequisitionId,
                    p_purpose: purpose,
                    p_is_bulk: false,
                    p_items: editItems
                }
            );

            if (result.error) throw result.error;

            const updatedRequisitionId = editingRequisitionId;

            console.log(
                "Requisition updated successfully:",
                updatedRequisitionId
            );
s
            successMessage =
                "Requisition updated successfully. Its classification and status have been recalculated.";

            form.reset();

            const container = getElement("requisitionItemsContainer");

            if (container) {
                container.innerHTML = "";
            }

            closeRequisitionModal();

            await loadRequisitions();

            await viewRequisitionDetails(updatedRequisitionId);

            showMessage(successMessage);

        } else {
            // CREATE NEW REQUISITION
            result = await supabase.rpc(
                "submit_requisition",
                {
                    p_purpose: purpose,
                    p_is_bulk: false,
                    p_items: requestedItems
                }
            );

            if (result.error) throw result.error;

            console.log(
                "Requisition submitted successfully:",
                result.data
            );

            successMessage =
                `Requisition submitted successfully. Requisition ID: ${result.data}`;

            form.reset();

            const container = getElement("requisitionItemsContainer");

            if (container) {
                container.innerHTML = "";
            }

            closeRequisitionModal();

            await loadRequisitions();

            showMessage(successMessage);
        }

    } catch (error) {
        console.error("Requisition submission error:", error);

        showMessage(
            error.message ||
            "Unable to save requisition. Please try again."
        );

    } finally {
        if (submitButton) {
            submitButton.disabled = false;
        }
    }
}



// ==========================================
// 13A. CLOSE REQUISITION DETAILS DRAWER
// ==========================================

function closeDetailDrawer() {
    const drawer = getElement("detailDrawer");

    if (!drawer) return;

    drawer.classList.add("hidden");
    drawer.setAttribute("aria-hidden", "true");
}


// ==========================================
// 13B. OPEN REQUISITION FOR EDITING
// ==========================================

async function openEditRequisitionModal(requisitionId) {

    // Find the selected requisition record.
    const record = requisitionRecords.find(
        item =>
            String(item.requisition_id) === String(requisitionId)
    );

    if (!record) {
        showMessage("Requisition record not found.");
        return;
    }

    // Verify that the current user is the original requester.
    if (String(record.requested_by) !== String(currentUser?.id)) {
        showMessage("You can only edit your own requisitions.");
        return;
    }

    // Only Pending requisitions can be edited.
    if (record.status !== "Pending") {
        showMessage("Only Pending requisitions can be edited.");
        return;
    }

    try {
        const { data, error } = await supabase
            .from("requisition_items")
            .select("item_id, requested_quantity")
            .eq("requisition_id", record.requisition_id);

        if (error) throw error;

        const existingItems = data || [];

        if (existingItems.length === 0) {
            showMessage("This requisition has no items to edit.");
            return;
        }

        const modal = getElement("requisitionModal");
        const form = getElement("requisitionForm");
        const container = getElement("requisitionItemsContainer");

        if (!modal || !form || !container) return;

        // Close the details drawer before opening the edit modal.
        closeDetailDrawer();

        // Set editing mode.
        editingRequisitionId = record.requisition_id;

        // Populate the existing requisition details.
        if (getElement("requisitionPurpose")) {
            getElement("requisitionPurpose").value =
                record.purpose || "";
        }

        // Rebuild the item rows using the saved item details.
        container.innerHTML = "";

        existingItems.forEach(item => {
            addRequisitionItemRow(
                item.item_id,
                item.requested_quantity
            );
        });

        updateRequisitionClassification();

        setRequisitionModalMode(true);

        modal.classList.remove("hidden");
        modal.setAttribute("aria-hidden", "false");

    } catch (error) {
        console.error("Unable to open requisition for editing:", error);

        showMessage(
            error.message ||
            "Unable to load requisition details for editing."
        );
    }
}


// ==========================================
// 13B. CANCEL REQUISITION
// ==========================================


async function handleCancelRequisition(requisitionId) {
    const record = requisitionRecords.find(
        item =>
            String(item.requisition_id) === String(requisitionId)
    );

    if (!record) {
        showMessage("Requisition record not found.");
        return;
    }

    const isAdmin = currentProfile?.role === "Admin";
    const isOwnRequest =
        String(record.requested_by) === String(currentUser?.id);

    // Admin can cancel any request.
    // Other users can only cancel their own requests.
    if (!isAdmin && !isOwnRequest) {
        showMessage("You can only cancel your own requisitions.");
        return;
    }

    // Only Pending and Approved requests can be cancelled.
    if (!["Pending", "Approved"].includes(record.status)) {
        showMessage(
            "Only Pending or Approved requisitions can be cancelled."
        );
        return;
    }

    const confirmed = window.confirm(
        "Are you sure you want to cancel this requisition? " +
        "Cancellation will be blocked if a Purchase Order allocation already exists."
    );

    if (!confirmed) return;

    const footer = getElement("drawerFooter");
    const buttons = footer?.querySelectorAll("button") || [];

    buttons.forEach(button => {
        button.disabled = true;
    });

    try {
        const { error } = await supabase.rpc(
            "cancel_requisition",
            {
                p_requisition_id: Number(requisitionId)
            }
        );

        if (error) throw error;

        await loadRequisitions();
        await viewRequisitionDetails(requisitionId);

        showMessage("Requisition cancelled successfully!");

    } catch (error) {
        console.error("Requisition cancellation error:", error);

        showMessage(
            error.message ||
            "Unable to cancel requisition. Please try again."
        );

        buttons.forEach(button => {
            button.disabled = false;
        });
    }
}


// ==========================================
// 15. HANDLE REQUISITION REVIEW
// ==========================================
async function handleReviewRequisition(requisitionId, decision) {
    const remarks =
        getElement("reviewRemarks")?.value.trim() || "";

    const actionText =
        decision === "Approved" ? "approve" : "reject";

    const confirmed = window.confirm(
        `Are you sure you want to ${actionText} this requisition?`
    );

    if (!confirmed) return;

    const footer = getElement("drawerFooter");
    const buttons = footer?.querySelectorAll("button") || [];

    buttons.forEach(button => {
        button.disabled = true;
    });

    try {
        // 1. Approve or reject the requisition.
        // Stock reservation is now handled inside this RPC
        // when the decision is Approved.
        const { error: reviewError } = await supabase.rpc(
            "review_requisition",
            {
                p_requisition_id: String(requisitionId),
                p_decision: decision,
                p_remarks: remarks || null
            }
        );

        if (reviewError) throw reviewError;

        // 2. Refresh requisitions and details
        await loadRequisitions();
        await viewRequisitionDetails(requisitionId);

        showMessage(
            decision === "Approved"
                ? "Requisition approved and stock reserved successfully."
                : "Requisition successfully rejected."
        );

    } catch (error) {
        console.error("Requisition review error:", error);

        showMessage(
            error.message ||
            "Unable to process requisition. Please try again."
        );

        buttons.forEach(button => {
            button.disabled = false;
        });
    }
}

// ==========================================
// 15A. RENDER REQUISITION ACTIONS
// ==========================================

function renderReviewActions(record) {
    const footer = getElement("drawerFooter");

    if (!footer) return;

    footer.innerHTML = "";

    const role = currentProfile?.role;

    const isAdmin = role === "Admin";
    const isHeadManager = role === "Head Manager";
    const isAuthorizedReviewer = isAdmin || isHeadManager;

    const isPending = record.status === "Pending";
    const isCancellable = ["Pending", "Approved"].includes(record.status);

    const isOwnRequest =
        String(record.requested_by) === String(currentUser?.id);

    // Admin can cancel any request.
    // Other users can only cancel their own requests.
    const canCancel =
        isCancellable && (isAdmin || isOwnRequest);

    let actionHTML = "";

    // CANCEL BUTTON
    if (canCancel) {
        actionHTML += `
            <div class="requester-actions">
                <button
                    type="button"
                    class="cancel-requisition-btn"
                    data-requisition-id="${escapeHTML(record.requisition_id)}"
                >
                    Cancel Requisition
                </button>
            </div>
        `;
    }

    // EDIT BUTTON FOR OWN PENDING REQUEST
    if (isOwnRequest && isPending) {
        actionHTML += `
            <div class="requester-actions">
                <p>You can edit your pending requisition.</p>

                <button
                    type="button"
                    class="edit-requisition-btn"
                    data-requisition-id="${escapeHTML(record.requisition_id)}"
                >
                    Edit Requisition
                </button>
            </div>
        `;

        footer.innerHTML = actionHTML;
        return;
    }

    // NO REVIEW ACTIONS FOR NON-PENDING REQUESTS
    if (!isPending) {
        footer.innerHTML = actionHTML || `
            <p>This requisition has already been reviewed or is no longer pending.</p>
        `;
        return;
    }

    // REVIEW PERMISSION
    if (!isAuthorizedReviewer) {
        footer.innerHTML = actionHTML || `
            <p>You do not have permission to review requisitions.</p>
        `;
        return;
    }

    // PREVENT SELF-APPROVAL
    if (isOwnRequest) {
        footer.innerHTML = actionHTML + `
            <p>You cannot review your own requisition.</p>
        `;
        return;
    }

    // HEAD MANAGER DEPARTMENT RESTRICTION
    if (isHeadManager) {
        const requester = getRequester(record.requested_by);

        if (!requester) {
            footer.innerHTML = actionHTML + `
                <p>Unable to verify the requester's department.</p>
            `;
            return;
        }

        const managerDepartment = currentProfile?.department;
        const requesterDepartment = requester.department;

        if (
            !managerDepartment ||
            !requesterDepartment ||
            managerDepartment !== requesterDepartment
        ) {
            footer.innerHTML = actionHTML + `
                <p>
                    You can only review requisitions submitted by employees
                    in your own department.
                </p>
            `;
            return;
        }
    }

    // APPROVE / REJECT BUTTONS
    actionHTML += `
        <div class="review-actions">
            <div class="form-group review-remarks-group">
                <label for="reviewRemarks">
                    Review Remarks
                    <span>Optional</span>
                </label>

                <textarea
                    id="reviewRemarks"
                    placeholder="Write your comments or reason for your decision..."
                    rows="3"
                ></textarea>
            </div>

            <div class="review-buttons">
                <button
                    type="button"
                    class="reject-requisition-btn"
                    data-review-id="${escapeHTML(record.requisition_id)}"
                    data-decision="Rejected"
                >
                    <span class="review-button-icon">×</span>
                    Reject Request
                </button>

                <button
                    type="button"
                    class="approve-requisition-btn"
                    data-review-id="${escapeHTML(record.requisition_id)}"
                    data-decision="Approved"
                >
                    <span class="review-button-icon">✓</span>
                    Approve Request
                </button>
            </div>
        </div>X
    `;

    footer.innerHTML = actionHTML;
}


// ==========================================
// 15B. LOAD REQUISITION PROGRESS DATA
// ==========================================

async function loadRequisitionProgressData(requisitionId, items) {
    const requisitionItemIds = items.map(
        item => item.requisition_item_id
    );

    if (requisitionItemIds.length === 0) {
        return {
            allocations: [],
            poItems: [],
            purchaseOrders: [],
            deliveries: [],
            deliveryItems: []
        };
    }

    // 1. LOAD PURCHASE ORDER ALLOCATIONS
    const {
        data: allocations,
        error: allocationError
    } = await supabase
        .from("purchase_order_requisition_items")
        .select(`
            allocation_id,
            requisition_item_id,
            po_item_id,
            quantity_allocated,
            quantity_fulfilled,
            allocation_status
        `)
        .in("requisition_item_id", requisitionItemIds);

    if (allocationError) throw allocationError;

    const allocationRecords = allocations || [];

    // 2. LOAD RELATED PURCHASE ORDER ITEMS
    const poItemIds = [
        ...new Set(
            allocationRecords
                .map(allocation => allocation.po_item_id)
                .filter(Boolean)
        )
    ];

    let poItems = [];

    if (poItemIds.length > 0) {
        const { data, error } = await supabase
            .from("purchase_order_items")
            .select(`
                po_item_id,
                po_id,
                quantity_ordered
            `)
            .in("po_item_id", poItemIds);

        if (error) throw error;

        poItems = data || [];
    }

    // 3. LOAD RELATED PURCHASE ORDERS
    const poIds = [
        ...new Set(
            poItems
                .map(item => item.po_id)
                .filter(Boolean)
        )
    ];

    let purchaseOrders = [];

    if (poIds.length > 0) {
        const { data, error } = await supabase
            .from("purchase_orders")
            .select(`
                po_id,
                po_number,
                approval_status,
                purchase_status
            `)
            .in("po_id", poIds);

        if (error) throw error;

        purchaseOrders = data || [];
    }

    // 4. LOAD DELIVERY RECORDS
    const {
        data: deliveries,
        error: deliveryError
    } = await supabase
        .from("event_deliveries")
        .select(`
            delivery_id,
            delivery_number,
            requisition_id,
            delivery_status
        `)
        .eq("requisition_id", requisitionId);

    if (deliveryError) throw deliveryError;

    const deliveryRecords = deliveries || [];

    // 5. LOAD DELIVERY ITEMS
    const deliveryIds = deliveryRecords.map(
        delivery => delivery.delivery_id
    );

    let deliveryItems = [];

    if (deliveryIds.length > 0) {
        const { data, error } = await supabase
            .from("delivery_items")
            .select(`
                delivery_item_id,
                delivery_id,
                item_id,
                quantity_requested,
                quantity_prepared,
                quantity_released,
                quantity_used,
                quantity_returned
            `)
            .in("delivery_id", deliveryIds);

        if (error) throw error;

        deliveryItems = data || [];
    }

    return {
        allocations: allocationRecords,
        poItems,
        purchaseOrders,
        deliveries: deliveryRecords,
        deliveryItems
    };
}


// ==========================================
// 15C. CALCULATE REQUISITION PROGRESS
// ==========================================

function calculateRequisitionProgress(record, items, progressData) {
    const {
        allocations,
        poItems,
        purchaseOrders,
        deliveries,
        deliveryItems
    } = progressData;

    const getItemAllocations = requisitionItemId =>
        allocations.filter(
            allocation =>
                String(allocation.requisition_item_id) ===
                String(requisitionItemId)
        );

    const getItemDeliveries = itemId =>
        deliveryItems.filter(
            deliveryItem =>
                String(deliveryItem.item_id) === String(itemId)
        );

    const itemProgress = items.map(item => {
        const requested = Number(item.requested_quantity || 0);
        const approved = Number(item.approved_quantity || 0);
        const available = Number(item.available_quantity || 0);
        const shortage = Number(item.shortage_quantity || 0);

        const itemAllocations = getItemAllocations(
            item.requisition_item_id
        );

        const allocated = itemAllocations.reduce(
            (total, allocation) =>
                total + Number(allocation.quantity_allocated || 0),
            0
        );

        const fulfilled = itemAllocations.reduce(
            (total, allocation) =>
                total + Number(allocation.quantity_fulfilled || 0),
            0
        );

        const itemPOItems = poItems.filter(poItem =>
            itemAllocations.some(
                allocation =>
                    String(allocation.po_item_id) ===
                    String(poItem.po_item_id)
            )
        );

        const itemPurchaseOrders = itemPOItems.map(poItem =>
            purchaseOrders.find(
                po => String(po.po_id) === String(poItem.po_id)
            )
        ).filter(Boolean);

        const itemDeliveryRecords = getItemDeliveries(item.item_id);

        const deliveryRequested = itemDeliveryRecords.reduce(
            (total, delivery) =>
                total + Number(delivery.quantity_requested || 0),
            0
        );

        const prepared = itemDeliveryRecords.reduce(
            (total, delivery) =>
                total + Number(delivery.quantity_prepared || 0),
            0
        );

        const released = itemDeliveryRecords.reduce(
            (total, delivery) =>
                total + Number(delivery.quantity_released || 0),
            0
        );

        const itemDeliveryIds = new Set(
            itemDeliveryRecords.map(delivery =>
                String(delivery.delivery_id)
            )
        );

        const itemDeliveries = deliveries.filter(delivery =>
            itemDeliveryIds.has(String(delivery.delivery_id))
        );

        const purchasingRequired = shortage > 0;

        const purchasingComplete =
            !purchasingRequired ||
            allocated > 0;

        const preparationTarget = approved;

        const preparationComplete =
            preparationTarget > 0 &&
            prepared >= preparationTarget;

        const releaseComplete =
            preparationTarget > 0 &&
            released >= preparationTarget;

        let stage = "Awaiting Approval";
        let stageDescription = "Waiting for requisition approval.";

        if (record.status === "Rejected") {
            stage = "Rejected";
            stageDescription = "This requisition was rejected.";

        } else if (record.status === "Cancelled") {
            stage = "Cancelled";
            stageDescription = "This requisition was cancelled.";

        } else if (record.status === "Pending") {
            stage = "Awaiting Approval";
            stageDescription = "Waiting for requisition approval.";

        } else if (record.status === "Fulfilled" && releaseComplete) {
            stage = "Completed";
            stageDescription = "All approved quantities have been released.";

        } else if (record.status === "Approved") {
            if (purchasingRequired && allocated === 0) {
                stage = "Awaiting Purchase Order";
                stageDescription = "Waiting for a Purchase Order allocation.";

            } else if (purchasingRequired && !purchasingComplete) {
                stage = "Purchasing";
                stageDescription = "Waiting for the shortage quantities to be received.";

            } else if (releaseComplete && itemDeliveries.every(
                delivery => delivery.delivery_status === "Completed"
            )) {
                stage = "Completed";
                stageDescription = "All approved quantities have been released.";

            } else if (preparationComplete) {
                stage = "Ready for Release";
                stageDescription = "All approved quantities have been prepared.";

            } else if (prepared > 0 || itemDeliveries.length > 0) {
                stage = "Preparing Items";
                stageDescription = "Items are being prepared for release.";

            } else if (purchasingRequired && purchasingComplete) {
                stage = "Preparing Items";
                stageDescription = "Shortage quantities have been received. Preparation can proceed.";

            } else {
                stage = "Preparing Items";
                stageDescription = "Approved items are ready for preparation.";
            }
        }

        return {
            requisitionItemId: item.requisition_item_id,
            itemId: item.item_id,
            itemName: item.item_name,
            requested,
            approved,
            available,
            shortage,
            allocated,
            fulfilled,
            deliveryRequested,
            prepared,
            released,
            purchasingRequired,
            purchasingComplete,
            preparationComplete,
            releaseComplete,
            stage,
            stageDescription,
            purchaseOrders: itemPurchaseOrders,
            deliveries: itemDeliveries
        };
    });

    const activeItems = itemProgress.filter(
        item => !["Rejected", "Cancelled"].includes(item.stage)
    );

    const hasShortage = activeItems.some(
        item => item.purchasingRequired
    );

    const allReleased =
        activeItems.length > 0 &&
        activeItems.every(item => item.releaseComplete);

    const allDeliveriesCompleted =
        activeItems.length > 0 &&
        activeItems.every(item =>
            item.deliveries.length > 0 &&
            item.deliveries.every(
                delivery => delivery.delivery_status === "Completed"
            )
        );

    let overallStage = "Awaiting Approval";
    let overallDescription = "Waiting for requisition approval.";

    if (record.status === "Rejected") {
        overallStage = "Rejected";
        overallDescription = "This requisition was rejected.";

    } else if (record.status === "Cancelled") {
        overallStage = "Cancelled";
        overallDescription = "This requisition was cancelled.";

    } else if (record.status === "Pending") {
        overallStage = "Awaiting Approval";

    } else if (
        record.status === "Fulfilled" &&
        allReleased &&
        allDeliveriesCompleted
    ) {
        overallStage = "Completed";
        overallDescription = "All approved quantities have been released and delivery is completed.";

    } else if (activeItems.some(
        item =>
            item.purchasingRequired &&
            item.allocated === 0
    )) {
        overallStage = "Awaiting Purchase Order";
        overallDescription = "Some items still need a Purchase Order.";

    } else if (activeItems.some(
        item =>
            item.purchasingRequired &&
            !item.purchasingComplete
    )) {
        overallStage = "Purchasing";
        overallDescription = "Some shortage quantities are still being purchased.";

    } else if (allReleased) {
        overallStage = "Delivery in Progress";
        overallDescription = "All quantities have been released. Delivery completion is being finalized.";

    } else if (activeItems.some(item => item.prepared > 0)) {
        overallStage = "Preparing Items";
        overallDescription = "Items are currently being prepared for release.";

    } else if (hasShortage) {
        overallStage = "Preparing Items";
        overallDescription = "Purchasing requirements have been fulfilled. Preparation can proceed.";

    } else {
        overallStage = "Preparing Items";
        overallDescription = "Approved items are ready for preparation.";
    }

    return {
        overallStage,
        overallDescription,
        itemProgress,
        hasShortage
    };
}



// ==========================================
// 15D. RENDER REQUISITION PROGRESS TRACKER
// ==========================================

function renderRequisitionProgressTracker(progress) {
    const {
        overallStage,
        overallDescription,
        itemProgress,
        hasShortage
    } = progress;

    const stages = [
        {
            name: "Awaiting Approval",
            description: "Request submitted"
        },
        ...(hasShortage ? [
            {
                name: "Awaiting Purchase Order",
                description: "Waiting for PO"
            }
        ] : []),
        {
            name: "Preparing Items",
            description: "Items being prepared"
        },
        {
            name: "Ready for Release",
            description: "Prepared for issuance"
        },
        {
            name: "Completed",
            description: "Items released"
        }
    ];

    const stageAliases = {
        "Delivery in Progress": "Ready for Release"
    };

    const displayedStage =
        stageAliases[overallStage] || overallStage;

    const currentIndex = stages.findIndex(
        stage => stage.name === displayedStage
    );

    const isTerminal =
        ["Rejected", "Cancelled"].includes(overallStage);

    const isCompleted = overallStage === "Completed";

    const trackerHTML = isTerminal
        ? `
            <div class="progress-terminal-state ${getStatusClass(overallStage)}">
                <strong>${escapeHTML(overallStage)}</strong>
                <p>${escapeHTML(overallDescription)}</p>
            </div>
        `
        : `
            <div class="requisition-progress-timeline">
                ${stages.map((stage, index) => {
                    const isDone =
                        isCompleted || index < currentIndex;

                    const isCurrent =
                        !isCompleted && index === currentIndex;

                    const stateClass = isDone
                        ? "completed"
                        : isCurrent
                            ? "current"
                            : "upcoming";

                    return `
                        <div class="progress-step ${stateClass}">
                            <div class="progress-step-indicator">
                                ${isDone ? "✓" : index + 1}
                            </div>

                            <div class="progress-step-content">
                                <strong>${escapeHTML(stage.name)}</strong>
                                <small>${escapeHTML(stage.description)}</small>
                            </div>
                        </div>
                    `;
                }).join("")}
            </div>
        `;

    const itemCards = itemProgress.map((item, index) => {
        const itemStage = item.stage;

        const purchasingText = item.purchasingRequired
            ? `
                <div class="progress-item-metric">
                    <span>Shortage</span>
                    <strong>${item.shortage}</strong>
                </div>

                <div class="progress-item-metric">
                    <span>PO Allocated</span>
                    <strong>${item.allocated} / ${item.shortage}</strong>
                </div>
            `
            : `
                <div class="progress-item-metric">
                    <span>Purchasing</span>
                    <strong>Not Required</strong>
                </div>
            `;

        return `
            <article class="progress-item-card">
                <div class="progress-item-header">
                    <div>
                        <small>ITEM ${String(index + 1).padStart(2, "0")}</small>
                        <h4>${escapeHTML(item.itemName)}</h4>
                    </div>

                    <span class="progress-item-status ${getStatusClass(itemStage)}">
                        ${escapeHTML(itemStage)}
                    </span>
                </div>

                <div class="progress-item-metrics">
                    <div class="progress-item-metric">
                        <span>Approved</span>
                        <strong>${item.approved}</strong>
                    </div>

                    ${purchasingText}

                    <div class="progress-item-metric">
                        <span>Prepared</span>
                        <strong>${item.prepared} / ${item.approved}</strong>
                    </div>

                    <div class="progress-item-metric">
                        <span>Released</span>
                        <strong>${item.released} / ${item.approved}</strong>
                    </div>
                </div>
            </article>
        `;
    }).join("");

    return `
        <section class="drawer-section requisition-progress-section">

            <div class="drawer-section-heading">
                <span class="drawer-section-icon">05</span>

                <div>
                    <h3>Requisition Progress</h3>
                    <p>Track this request from approval to completion.</p>
                </div>
            </div>

            <div class="requisition-progress-card">

                <div class="progress-overview">
                    <div>
                        <span class="progress-label">CURRENT STAGE</span>
                        <h3>${escapeHTML(overallStage)}</h3>
                        <p>${escapeHTML(overallDescription)}</p>
                    </div>
                </div>

                ${trackerHTML}

            </div>

            <div class="progress-items-heading">
                <h4>Item Progress</h4>
                <p>Individual progress for each requested item.</p>
            </div>

            <div class="progress-items-list">
                ${itemCards || `
                    <p class="drawer-no-items">
                        No item progress is available.
                    </p>
                `}
            </div>

        </section>
    `;
}



// ==========================================
// 16. VIEW REQUISITION DETAILS
// ==========================================

async function viewRequisitionDetails(requisitionId) {
    const record = requisitionRecords.find(
        item => String(item.requisition_id) === String(requisitionId)
    );

    if (!record) {
        showMessage("Requisition record not found.");
        return;
    }

    const drawer = getElement("detailDrawer");
    const drawerBody = getElement("drawerBody");

    if (!drawer || !drawerBody) return;

    const requester = getRequester(record.requested_by);

    drawer.classList.remove("hidden");

    if (getElement("drawerId")) {
        getElement("drawerId").textContent =
            record.requisition_number || "Requisition Details";
    }

    drawerBody.innerHTML = `
        <div class="drawer-loading">
            <span class="drawer-loading-dot"></span>
            Loading requisition details...
        </div>
    `;

    try {
        const { data, error } = await supabase
            .from("requisition_items")
            .select("*")
            .eq("requisition_id", record.requisition_id);

        if (error) throw error;

        const items = data || [];

        const itemDetails = items.map(item => {
            const inventoryItem = inventoryItems.find(
                inventory =>
                    String(inventory.item_id) === String(item.item_id)
            );

            return {
                ...item,
                item_name: inventoryItem?.item_name || "Unknown Item",
                unit: inventoryItem?.unit || ""
            };
        });


        // LOAD PURCHASING AND DELIVERY PROGRESS
        const progressData = await loadRequisitionProgressData(
            record.requisition_id,
            itemDetails
        );

        // CALCULATE OVERALL AND PER-ITEM PROGRESS
        const requisitionProgress = calculateRequisitionProgress(
            record,
            itemDetails,
            progressData
        );

        // GENERATE TRACKER HTML
        const progressTrackerHTML =
            renderRequisitionProgressTracker(requisitionProgress);

        const status = record.status || "Pending";
        const statusClass = getStatusClass(status);

        const totalRequested = itemDetails.reduce(
            (total, item) =>
                total + Number(item.requested_quantity || 0),
            0
        );

        const totalApproved = itemDetails.reduce(
            (total, item) =>
                total + Number(item.approved_quantity || 0),
            0
        );

        const formatQuantity = value =>
            Number(value || 0).toLocaleString("en-PH");

        drawerBody.innerHTML = `

            <!-- REQUISITION SUMMARY -->
            <section class="drawer-summary-card">

                <div class="drawer-summary-top">
                    <div>
                        <span class="drawer-section-kicker">
                            REQUISITION RECORD
                        </span>

                        <h3>Request Overview</h3>
                    </div>

                    <span class="status-badge status-${escapeHTML(statusClass)}">
                        ${escapeHTML(status)}
                    </span>
                </div>

                <div class="drawer-summary-meta">
                    <div class="drawer-summary-meta-item">
                        <span>Request Date</span>
                        <strong>${formatDate(record.request_date)}</strong>
                    </div>

                    <div class="drawer-summary-meta-item">
                        <span>Request Type</span>
                        <strong>
                            ${record.is_bulk ? "Bulk Requisition" : "Regular Requisition"}
                        </strong>
                    </div>
                </div>

            </section>

            ${progressTrackerHTML}


            <!-- REQUESTER INFORMATION -->
            <section class="drawer-section">

                <div class="drawer-section-heading">
                    <span class="drawer-section-icon">01</span>

                    <div>
                        <h3>Requester Information</h3>
                        <p>Details of the person who submitted this request.</p>
                    </div>
                </div>

                <div class="drawer-info-grid">

                    <div class="drawer-info-card">
                        <span>Requester</span>
                        <strong>
                            ${escapeHTML(getFullName(requester))}
                        </strong>
                    </div>

                    <div class="drawer-info-card">
                        <span>Department</span>
                        <strong>
                            ${escapeHTML(requester?.department || "N/A")}
                        </strong>
                    </div>

                </div>

            </section>


            <!-- PURPOSE -->
            <section class="drawer-section">

                <div class="drawer-section-heading">
                    <span class="drawer-section-icon">02</span>

                    <div>
                        <h3>Purpose of Request</h3>
                        <p>Reason provided for requesting these supplies.</p>
                    </div>
                </div>

                <div class="drawer-purpose-card">
                    <span class="drawer-purpose-mark">“</span>

                    <p>
                        ${escapeHTML(record.purpose || "No purpose provided.")}
                    </p>
                </div>

            </section>


            <!-- REQUESTED ITEMS -->
            <section class="drawer-section">

                <div class="drawer-section-heading drawer-items-section-heading">
                    <span class="drawer-section-icon">03</span>

                    <div>
                        <h3>Requested Items</h3>
                        <p>
                            ${itemDetails.length}
                            ${itemDetails.length === 1 ? "item" : "items"} included in this request.
                        </p>
                    </div>
                </div>

                <div class="drawer-item-summary">

                    <div>
                        <span>Total Requested</span>
                        <strong>${formatQuantity(totalRequested)}</strong>
                    </div>

                    <div>
                        <span>Total Approved</span>
                        <strong>${formatQuantity(totalApproved)}</strong>
                    </div>

                </div>

                <div class="drawer-items-list">

                    ${
                        itemDetails.length === 0
                            ? `
                                <div class="drawer-no-items">
                                    No requested items found.
                                </div>
                            `
                            : itemDetails.map((item, index) => {
                                const requested = Number(item.requested_quantity || 0);
                                const approved = Number(item.approved_quantity || 0);
                                const available = Number(item.available_quantity || 0);
                                const shortage = Number(item.shortage_quantity || 0);

                                return `
                                    <article class="drawer-item-card">

                                        <div class="drawer-item-card-header">
                                            <div class="drawer-item-number">
                                                ITEM ${String(index + 1).padStart(2, "0")}
                                            </div>

                                            <span class="drawer-item-stock-tag ${
                                                shortage > 0
                                                    ? "has-shortage"
                                                    : "stock-sufficient"
                                            }">
                                                ${
                                                    shortage > 0
                                                        ? "Shortage"
                                                        : "Sufficient"
                                                }
                                            </span>
                                        </div>

                                        <h4>
                                            ${escapeHTML(item.item_name)}
                                        </h4>

                                        <p class="drawer-item-unit">
                                            Unit: ${escapeHTML(item.unit || "N/A")}
                                        </p>

                                        <div class="drawer-item-quantities">

                                            <div>
                                                <span>Requested</span>
                                                <strong>${formatQuantity(requested)}</strong>
                                            </div>

                                            <div>
                                                <span>Approved</span>
                                                <strong>${formatQuantity(approved)}</strong>
                                            </div>

                                            <div>
                                                <span>Available</span>
                                                <strong>${formatQuantity(available)}</strong>
                                            </div>

                                            <div class="${shortage > 0 ? "quantity-shortage" : ""}">
                                                <span>Shortage</span>
                                                <strong>${formatQuantity(shortage)}</strong>
                                            </div>

                                        </div>

                                    </article>
                                `;
                            }).join("")
                    }

                </div>

            </section>


            <!-- REMARKS -->
            <section class="drawer-section">

                <div class="drawer-section-heading">
                    <span class="drawer-section-icon">04</span>

                    <div>
                        <h3>Remarks</h3>
                        <p>Additional notes about this requisition.</p>
                    </div>
                </div>

                <div class="drawer-remarks-card">
                    ${
                        record.remarks
                            ? escapeHTML(record.remarks)
                            : "No remarks have been added to this requisition."
                    }
                </div>

            </section>

        `;

        // Preserve existing role and status-based actions.
        renderReviewActions(record);

    } catch (error) {
        console.error("Requisition detail loading error:", error);

        drawerBody.innerHTML = `
            <div class="drawer-error-state">
                <strong>Unable to load requisition details.</strong>
                <p>Please refresh the page and try again.</p>
            </div>
        `;
    }
}

// ==========================================
// 17. LOGOUT
// ==========================================

async function logout() {
    const { error } = await supabase.auth.signOut();

    if (error) {
        console.error("Logout error:", error);
        showMessage("Unable to log out. Please try again.");
        return;
    }

    window.location.href = "../index.html";
}

// ==========================================
// 18. EVENT LISTENERS
// ==========================================

function setupEventListeners() {

    getElement("newRequisitionBtn")?.addEventListener(
        "click",
        openRequisitionModal
    );

    getElement("closeRequisitionModal")?.addEventListener(
        "click",
        closeRequisitionModal
    );

    getElement("cancelRequisition")?.addEventListener(
        "click",
        closeRequisitionModal
    );

    getElement("addRequisitionItem")?.addEventListener(
        "click",
        addRequisitionItemRow
    );

    getElement("requisitionForm")?.addEventListener(
        "submit",
        handleRequisitionSubmission
    );

    document
    .getElementById("saveBulkThresholds")
    ?.addEventListener("click", saveBulkThresholds);

    // CLOSE REQUISITION DETAILS DRAWER
    getElement("detailDrawer")?.addEventListener("click", event => {

        if (
            event.target.closest("#closeDrawerBtn") ||
            event.target.closest("#closeDetailDrawer")
        ) {
            closeDetailDrawer();
        }

    });
    // ==========================================
    // APPROVE / REJECT / EDIT / CANCEL BUTTONS
    // ==========================================

    getElement("drawerFooter")?.addEventListener(
        "click",
        event => {

            // EDIT REQUISITION
            const editButton = event.target.closest(
                ".edit-requisition-btn"
            );

            if (editButton) {
                const requisitionId = editButton.dataset.requisitionId;

                openEditRequisitionModal(requisitionId);
                return;
            }

            // CANCEL REQUISITION
            const cancelButton = event.target.closest(
                ".cancel-requisition-btn"
            );

            if (cancelButton) {
                const requisitionId = cancelButton.dataset.requisitionId;

                handleCancelRequisition(requisitionId);
                return;
            }

            // APPROVE / REJECT REQUISITION
            const reviewButton = event.target.closest(
                ".approve-requisition-btn, .reject-requisition-btn"
            );

            if (!reviewButton) return;

            const requisitionId = reviewButton.dataset.reviewId;
            const decision = reviewButton.dataset.decision;

            handleReviewRequisition(requisitionId, decision);
        }
    );

    getElement("logoutBtn")?.addEventListener(
        "click",
        logout
    );

    // SEARCH, STATUS, AND DATE FILTERS
    ["searchInput", "statusFilter", "dateFilter"].forEach(id => {

        getElement(id)?.addEventListener("input", () => {
            currentPage = 1;
            displayRequisitionRecords();
        });

        getElement(id)?.addEventListener("change", () => {
            currentPage = 1;
            displayRequisitionRecords();
        });
    });

    // PAGINATION
    getElement("previousPageBtn")?.addEventListener(
        "click",
        previousPage
    );

    getElement("nextPageBtn")?.addEventListener(
        "click",
        nextPage
    );

    // VIEW REQUISITION DETAILS
    getElement("requisitionTableBody")?.addEventListener(
        "click",
        event => {
            const button = event.target.closest(
                ".view-requisition-btn"
            );

            if (!button) return;

            viewRequisitionDetails(button.dataset.viewId);
        }
    );

        // Bulk Threshold Management
document
    .getElementById("manageBulkThresholdsBtn")
    ?.addEventListener("click", () => {
        console.log("Manage Thresholds button clicked!");
        openBulkThresholdModal();
    });

    document
        .getElementById("closeBulkThresholdModal")
        ?.addEventListener("click", closeBulkThresholdModal);

    document
        .getElementById("cancelBulkThreshold")
        ?.addEventListener("click", closeBulkThresholdModal);

    document
        .getElementById("saveBulkThresholds")
        ?.addEventListener("click", saveBulkThresholds);
}

// ==========================================
// 19. START THE PAGE
// ==========================================

setupEventListeners();
initializePage();