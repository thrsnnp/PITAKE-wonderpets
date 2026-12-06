
import { supabase } from "./supabaseClient.js";


let canManageSupplierReturns = false;
document.addEventListener("DOMContentLoaded", () => {
  const $ = id => document.getElementById(id);
  const today = () => { const d = new Date(); return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,10); };
  let deliveries = [], eligibleRequisitions = [];
  let preparationTarget = null;
  let selectedId = null;
  let currentUser = null;
  let eventBusy = false, usageRetry = null, returnRetry = null;

  const selected = () =>
    deliveries.find((delivery) => delivery.id === selectedId);

  function formatDate(iso) {
    if (!iso) return "—";

    return new Date(`${iso}T00:00:00`).toLocaleDateString(
      "en-GB",
      {
        day: "2-digit",
        month: "short",
        year: "numeric"
      }
    );
  }

  function make(tag, text = "", className = "") {
    const element = document.createElement(tag);
    element.textContent = text;
    if (className) element.className = className;
    return element;
  }

  function open(id) {
    $(id).hidden = false;
  }

  function close(id) {
    if(eventBusy) return;
    $(id).hidden = true;
  }

  function statusBadge(status) {
    const badge = make(
      "span",
      status,
      "delivery-status delivery-status-" +
        status.toLowerCase().replaceAll(" ", "-")
    );
    return badge;
  }

  /* EVENT DELIVERIES PAGINATION V1 */

  function refresh() {
    populateRequesterFilter();

    const search = $("deliverySearch").value.toLowerCase().trim();
    const status = $("deliveryStatusFilter").value;
    const requester = $("deliveryRequesterFilter").value;
    const date = $("deliveryDateFilter").value;

    const filtered = deliveries.filter((delivery) => {
      const searchable =
        `${delivery.id} ${delivery.requisition} ${delivery.event} ${delivery.venue} ${delivery.requester} ${delivery.items.map(i=>i.name).join(" ")}`.toLowerCase();

      return (
        searchable.includes(search) &&
        (!status || delivery.status === status) &&
        (!requester || delivery.requester === requester) &&
        (!date || delivery.isoDate === date)
      );
    });

    const pageRows = paginateDeliveryRecords(
        "events",
        filtered,
        "deliveryCount",
        "deliveries",
        refresh,
        JSON.stringify([
            search,
            status,
            requester,
            date
        ])
    );

    const body = $("deliveryTableBody");
    body.replaceChildren();

    if (filtered.length === 0) {
      const row = document.createElement("tr");
      const cell = make(
        "td",
        "No deliveries found.",
        "delivery-empty"
      );
      cell.colSpan = 8;
      row.appendChild(cell);
      body.appendChild(row);
    }

    pageRows.forEach((delivery) => {
      const row = document.createElement("tr");

      [
        delivery.id,
        delivery.event,
        formatDate(delivery.isoDate),
        delivery.requester,
        `${delivery.items.length} ${delivery.items.length === 1 ? "line item" : "line items"}`,
        formatDate(delivery.releaseDate)
      ].forEach((value) => {
        row.appendChild(make("td", value));
      });

      const statusCell = document.createElement("td");
      statusCell.appendChild(statusBadge(delivery.status));
      row.appendChild(statusCell);

      const actionCell = document.createElement("td");
      const viewButton = make(
        "button",
        delivery.queue && delivery.canPrepare ? "Prepare Items" : "View",
        "delivery-view-btn"
      );
      viewButton.type = "button";
      viewButton.addEventListener("click", () => {
        if(delivery.queue && delivery.canPrepare) openPreparation(delivery); else showDetails(delivery.id);
      });
      actionCell.appendChild(viewButton);
      row.appendChild(actionCell);

      row.addEventListener("click", (event) => {
        if (!event.target.closest("button")) {
          showDetails(delivery.id);
        }
      });

      body.appendChild(row);
    });



    $("totalDeliveries").textContent = deliveries.length;

    $("pendingDeliveries").textContent = deliveries.filter(
      (delivery) => delivery.status === "Ready for Preparation"
    ).length;

    $("releasedItems").textContent = deliveries.reduce(
      (sum, delivery) =>
        sum + delivery.items.reduce(
          (itemSum, item) => itemSum + item.released,
          0
        ),
      0
    );

    $("pendingReturns").textContent = deliveries.filter(
      (delivery) =>
        delivery.status === "Released" ||
        delivery.status === "Partially Returned"
    ).length;

  }

  function populateRequesterFilter() {
    const filter = $("deliveryRequesterFilter");
    const currentValue = filter.value;

    filter.replaceChildren(
      new Option("All requesters", "")
    );

    const requesters = [
      ...new Set(deliveries.map((delivery) => delivery.requester))
    ].sort();

    requesters.forEach((name) => {
      filter.add(new Option(name, name));
    });

    filter.value = requesters.includes(currentValue)
      ? currentValue
      : "";
  }

  function showDetails(id) {
    selectedId = id;

    const delivery = selected();
    if (!delivery) return;

    $("deliveryDetailsTitle").textContent = delivery.id;
    $("detailEventName").textContent = delivery.event;

    $("detailEventInfo").textContent =
      `${formatDate(delivery.isoDate)} · ${delivery.venue}`;

    $("detailRequester").textContent = delivery.requester;
    $("detailPersonnel").textContent = delivery.personnel;
    $("detailRequisition").textContent = delivery.requisition;

    $("detailStatus").replaceWith(
      Object.assign(statusBadge(delivery.status), {
        id: "detailStatus"
      })
    );

    renderChecklist(delivery);
    renderActions(delivery);

    open("deliveryDetailsModal");
  }

  function renderChecklist(delivery) {
    const container = $("deliveryChecklist");
    container.replaceChildren();

    const header = make(
      "div",
      "",
      "delivery-checklist-header"
    );

    ["Item", "Req.", "Prep.", "Rel.", "Used", "Return"].forEach(
      (label) => header.appendChild(make("span", label))
    );

    container.appendChild(header);

    delivery.items.forEach((item) => {
      const row = make(
        "div",
        "",
        "delivery-checklist-row"
      );

      const description = document.createElement("div");
      description.appendChild(make("strong", item.name));
      description.appendChild(
        make("small", `${item.type} · ${item.condition}`)
      );

      row.appendChild(description);
      row.appendChild(make("span", String(item.requested)));
      row.appendChild(make("span", String(item.prepared)));
      row.appendChild(make("span", String(item.released)));

      row.appendChild(
        make(
          "span",
          item.type === "Consumable" ? String(item.used) : "—"
        )
      );

      row.appendChild(
        make(
          "span",
          String(item.returned)
        )
      );

      container.appendChild(row);
    });
  }

  function renderActions(delivery) {
    const footer = $("deliveryActionFooter"); footer.replaceChildren();
    const action = (label, fn) => { const b=make("button",label,"delivery-primary-btn"); b.type="button"; b.disabled=eventBusy; b.onclick=fn; footer.append(b); };
    if(delivery.queue) { if(delivery.canPrepare && delivery.items.length) action("Prepare Items",()=>openPreparation(delivery)); else footer.append(make("p","View only — preparation requires authorization and visible item details.","delivery-workflow-note")); return; }
    if(!delivery.reqId || !delivery.canPrepare) {footer.append(make("p","View only — no authorized workflow actions.","delivery-workflow-note"));return;}
    if(delivery.status==="Pending Preparation") action("Prepare Items",()=>advanceEvent(delivery,"prepare_event_delivery","Prepare all approved items? All shortages must be resolved."));
    else if(delivery.status==="Ready for Release") action(
      delivery.deliveryType === "Replenishment"
        ? "Issue Supplies"
        : "Release Items",
      () => advanceEvent(
        delivery,
        "release_event_delivery",
        delivery.deliveryType === "Replenishment"
          ? "Issue all prepared supplies? This deducts inventory and completes the replenishment."
          : "Release all prepared items? This deducts physical and reserved inventory."
      )
    );
    else if(delivery.deliveryType !== "Replenishment" && delivery.canPrepare && ["Released","Partially Returned"].includes(delivery.status)) {
      if(delivery.items.some(i=>i.type==="Consumable" && outstanding(i)>0)) action("Record Usage",()=>openUsage(delivery));
      if(delivery.items.some(i=>outstanding(i)>0)) action("Inspect Returns",()=>openReturns(delivery));
    }
    if(!footer.children.length) footer.append(make("p","No further inventory actions available.","delivery-workflow-note"));
  }
  const outstanding = i => Number(i.released)-Number(i.used)-Number(i.returned);
  async function reloadEvent(d) {try {await loadDeliveries(); if(!$('deliveryDetailsModal').hidden) showDetails(d.id);} catch(e){showLoadError(e); await deliveryMessage("Saved, but refresh failed. Reload the page: "+e.message);}}
  async function eventMutation(d, rpc, args, prompt, modal, retry) {
    if(eventBusy || !d.reqId || !d.canPrepare) return;
    eventBusy=true; renderActions(d);
    const form=modal?$(modal).querySelector('form'):null;
    const controls=form?[...form.elements].filter(e=>!e.disabled):[]; controls.forEach(e=>e.disabled=true);
    try {
      if(!await deliveryConfirm(prompt)) return;
      const {data,error}=await supabase.rpc(rpc,args); if(error) throw error;
      if(!data?.success) throw new Error("Server did not confirm success.");
      if(retry==='usage') usageRetry=null; if(retry==='return') returnRetry=null;
      if(modal) $(modal).hidden=true;
      await reloadEvent(d); await deliveryMessage(data.message||"Delivery updated.");
    } catch(e){await deliveryMessage("Unable to confirm update: "+e.message+". Refresh to verify before changing the request; retry identical details if needed.");}
    finally {eventBusy=false;controls.forEach(e=>e.disabled=false);if(selected()) renderActions(selected());}
  }
  function advanceEvent(d,rpc,prompt){return eventMutation(d,rpc,{p_delivery_id:d.dbId},prompt);}
  function openUsage(d){
    const root=$("deliveryUsageItems");root.replaceChildren();
    const group=make("div","","delivery-form-group"), select=make("select");select.id="eventUsageItem";select.required=true;
    for(const i of d.items.filter(i=>i.type==="Consumable"&&outstanding(i)>0)) select.add(new Option(`${i.name} — outstanding ${outstanding(i)}`,String(i.dbId)));
    const qty=make("input");qty.id="eventUsageQty";qty.type="number";qty.min=1;qty.step=1;qty.required=true;
    const remarks=make("textarea");remarks.id="eventUsageRemarks";remarks.placeholder="Optional remarks";
    const sync=()=>{qty.max=outstanding(d.items.find(i=>String(i.dbId)===select.value));qty.value="";};select.onchange=sync;sync();
    group.append(make("label","Consumable"),select,make("label","Quantity used"),qty,make("label","Remarks"),remarks);root.append(group);open("deliveryUsageModal");
  }
  $("deliveryUsageForm").onsubmit=e=>{e.preventDefault();const d=selected();if(!d||eventBusy)return;const args={p_delivery_item_id:Number($("eventUsageItem").value),p_quantity:Number($("eventUsageQty").value),p_remarks:$("eventUsageRemarks").value.trim()||null};const key=JSON.stringify(args);if(usageRetry?.key!==key)usageRetry={key,id:crypto.randomUUID()};eventMutation(d,"record_delivery_item_usage",{...args,p_request_id:usageRetry.id},"Record this consumable usage?", "deliveryUsageModal","usage");};
  async function openReturns(d){
    if(eventBusy)return;eventBusy=true;renderActions(d);
    try {
      const root=$("deliveryReturnItems");root.replaceChildren();$("deliveryReturnRemarks").value="";
      const personnel=make("select");personnel.id="eventReturnedBy";personnel.required=true;personnel.add(new Option("Select returning personnel",""));
      const users=await fetchReportPages("users","id,first_name,last_name",q=>q.eq("is_active",true).order("id"));for(const u of users)personnel.add(new Option(`${u.first_name} ${u.last_name}`,u.id));
      const group=make("div","","delivery-form-group");group.append(make("label","Returned by"),personnel);root.append(group);
      const conditions=["Good","Damaged","Defective","Needs Maintenance"];
      for(const i of d.items.filter(i=>outstanding(i)>0)){
        const card=make("div","","event-requisition-card");card.append(make("strong",`${i.name} — outstanding ${outstanding(i)}`));
        if(i.type==="Equipment"){
          const assets=await fetchReportPages("delivery_item_assets","asset_id,item_assets(asset_code)",q=>q.eq("delivery_item_id",i.dbId).eq("asset_status","Released").order("asset_id"));
          for(const a of assets){const row=make("div","","delivery-form-group");const sel=make("select");sel.dataset.item=i.dbId;sel.dataset.asset=a.asset_id;sel.add(new Option("Not returned",""));for(const condition of conditions)sel.add(new Option(condition,condition));row.append(make("label",a.item_assets?.asset_code||`Asset #${a.asset_id}`),sel);card.append(row);}
        }else for(const condition of conditions){const row=make("div","","delivery-form-group");const qty=make("input");qty.type="number";qty.min=0;qty.max=outstanding(i);qty.step=1;qty.value=0;qty.dataset.item=i.dbId;qty.dataset.condition=condition;row.append(make("label",condition),qty);card.append(row);}
        root.append(card);
      }open("deliveryReturnModal");
    }catch(e){await deliveryMessage("Unable to load return details: "+e.message);}finally{eventBusy=false;renderActions(d);}
  }
  $("deliveryReturnForm").onsubmit=e=>{e.preventDefault();const d=selected();if(!d||eventBusy)return;const lines=[];for(const el of $("deliveryReturnItems").querySelectorAll("[data-item]")){if(el.dataset.asset){if(el.value)lines.push({delivery_item_id:Number(el.dataset.item),quantity:1,condition:el.value,asset_ids:[Number(el.dataset.asset)]});}else if(Number(el.value)>0)lines.push({delivery_item_id:Number(el.dataset.item),quantity:Number(el.value),condition:el.dataset.condition});}if(!lines.length){deliveryMessage("Select at least one returned item.");return;}for(const i of d.items){if(lines.filter(l=>l.delivery_item_id===Number(i.dbId)).reduce((s,l)=>s+l.quantity,0)>outstanding(i)){deliveryMessage("Return exceeds outstanding quantity for "+i.name);return;}}const args={p_delivery_id:d.dbId,p_returned_by:$("eventReturnedBy").value,p_items:lines,p_remarks:$("deliveryReturnRemarks").value.trim()||null};const key=JSON.stringify(args);if(returnRetry?.key!==key)returnRetry={key,id:crypto.randomUUID()};eventMutation(d,"record_event_delivery_return",{...args,p_request_id:returnRetry.id},"Confirm these inspected returns?", "deliveryReturnModal","return");};
  /* PITAKE REPLENISHMENT JS V1 */

  function setPreparationType(type) {
    const d = preparationTarget;

    if (!d || eventBusy) return;

    const allowed = d.items.length > 0 &&
      d.items.every(i => i.type === "Consumable");

    if (type === "Replenishment" && !allowed) {
      deliveryMessage(
        "Replenishment is available for consumable supplies only."
      );
      return;
    }

    const isEvent = type === "Event";

    $("deliveryPreparationType").value = type;

    $("selectEventType").classList.toggle(
      "active", isEvent
    );

    $("selectReplenishmentType").classList.toggle(
      "active", !isEvent
    );

    $("selectEventType").setAttribute(
      "aria-pressed", String(isEvent)
    );

    $("selectReplenishmentType").setAttribute(
      "aria-pressed", String(!isEvent)
    );

    $("deliveryEventFields").hidden = !isEvent;
    $("deliveryReplenishmentFields").hidden = isEvent;

    [
      "deliveryEventName",
      "deliveryEventDate",
      "deliveryVenue",
      "deliveryClientName"
    ].forEach(id => {
      $(id).disabled = !isEvent;
      $(id).required = isEvent;
    });

    [
      "deliveryIssuanceDate",
      "deliveryRecipientName",
      "deliveryReplenishmentPurpose"
    ].forEach(id => {
      $(id).disabled = isEvent;
      $(id).required = !isEvent;
    });

    $("deliveryDepartment").disabled = isEvent;

    if (!isEvent) {
      $("deliveryDepartment").value =
        d.department || "";

      if (!$("deliveryIssuanceDate").value) {
        $("deliveryIssuanceDate").value = today();
      }

      if (!$("deliveryRecipientName").value) {
        $("deliveryRecipientName").value =
          d.requester || "";
      }

      if (!$("deliveryReplenishmentPurpose").value) {
        $("deliveryReplenishmentPurpose").value =
          d.event || "";
      }
    }
  }

  $("selectEventType").addEventListener(
    "click",
    () => setPreparationType("Event")
  );

  $("selectReplenishmentType").addEventListener(
    "click",
    () => setPreparationType("Replenishment")
  );

  function openPreparation(d) {
    if(eventBusy || !d.queue || !d.canPrepare || !d.items.length) return;
    preparationTarget=d;
    $("createDeliveryForm").reset();

    $("selectReplenishmentType").disabled =
      !d.items.every(i => i.type === "Consumable");

    $("selectReplenishmentType").title =
      $("selectReplenishmentType").disabled
        ? "Available for consumable supplies only"
        : "Prepare supplies for internal replenishment";

    setPreparationType("Event");
    $("deliveryRequisitionNote").textContent=`${d.requisition} · ${d.requester} · ${d.department} — Fully reserved. Stock is deducted only upon release.`;
    const root=$("deliveryItemRows"); root.replaceChildren();
    for(const i of d.items){const card=make("div","","event-requisition-card");card.append(make("strong",i.name),make("p",`Approved: ${i.requested} · Reserved: ${i.requested}`));root.append(card);}
    $("deliveryDetailsModal").hidden=true;
    open("createDeliveryModal");
  }
  async function loadDeliveries() {
    const rows = await fetchReportPages("event_deliveries", "delivery_id,delivery_number,delivery_type,recipient_name,issuance_date,replenishment_purpose,delivery_status,requested_by,prepared_by,requisition_id,release_date,events(event_name,event_date,venue),delivery_items(delivery_item_id,quantity_requested,quantity_prepared,quantity_released,quantity_used,quantity_returned,condition_before,condition_after,items(item_name,category_id))", q => q.order("delivery_id", {ascending:false}));
    const metadata = await deliveryReadRPC("delivery_list_event_metadata");
const metadataMap = new Map(metadata.map(m => [String(m.delivery_id), m]));
const ids = [...new Set(rows.flatMap(r => [r.requested_by,r.prepared_by]).filter(Boolean))];
    const names = new Map();
    for(let i=0;i<ids.length;i+=100) {
      const {data,error} = await supabase.from("users").select("id,first_name,last_name").in("id",ids.slice(i,i+100));
      if(!error) for(const u of data||[]) names.set(u.id,[u.first_name,u.last_name].filter(Boolean).join(" "));
    }
    const person = id => id ? names.get(id)||"User (name unavailable)" : "—";
    deliveries = rows.map(r => ({dbId:r.delivery_id,reqId:r.requisition_id,id:r.delivery_number,deliveryType:r.delivery_type||"Event",
recipient:r.recipient_name||"",
event:r.delivery_type==="Replenishment"
  ? (r.replenishment_purpose||"Internal Replenishment")
  : (r.events?.event_name||"—"),
isoDate:r.delivery_type==="Replenishment"
  ? (r.issuance_date||"")
  : (r.events?.event_date||""),
venue:r.delivery_type==="Replenishment"
  ? ("Replenishment | Recipient: "+(r.recipient_name||"—"))
  : (r.events?.venue||"—"),requester:metadataMap.get(String(r.delivery_id))?.requester_name || person(r.requested_by),department:metadataMap.get(String(r.delivery_id))?.requester_department,personnel:person(r.prepared_by),requisition:metadataMap.get(String(r.delivery_id))?.requisition_number || (r.requisition_id ? `#${r.requisition_id}` : "—"),releaseDate:r.release_date?.slice(0,10)||"",status:({Pending:"Pending Preparation",Prepared:"Ready for Release"})[r.delivery_status]||r.delivery_status,items:(r.delivery_items||[]).map(i=>({dbId:i.delivery_item_id,name:i.items?.item_name||"Unknown item",type:({1:"Consumable",2:"Equipment",3:"Rental Costume"})[i.items?.category_id]||"Item",requested:i.quantity_requested,prepared:i.quantity_prepared,released:i.quantity_released,used:i.quantity_used,returned:i.quantity_returned,condition:i.condition_after||i.condition_before||"—"}))}));
    const {data:queue,error:queueError}=await supabase.rpc("get_ready_event_requisitions");
    if(queueError) throw queueError;
    const ready=[];
const readyItems = await deliveryReadRPC("delivery_list_ready_requisition_items");
    for(const r of queue||[]){
      const lines = readyItems
    .filter(i => String(i.requisition_id) === String(r.requisition_id))
    .map(i => ({
        approved_quantity: i.approved_quantity,
        items: {
            item_name: i.item_name,
            category_id: i.category_id
        }
    }));
const error = null;
      const items=(lines||[]).map(i=>({name:i.items?.item_name||"Unknown item",type:({1:"Consumable",2:"Equipment",3:"Rental Costume"})[i.items?.category_id]||"Item",requested:i.approved_quantity,prepared:0,released:0,used:0,returned:0,condition:"Reserved"}));
      const complete=!error && items.length===Number(r.total_items) && items.reduce((s,i)=>s+Number(i.requested),0)===Number(r.total_quantity);
      ready.push({queue:true,reqId:r.requisition_id,id:r.requisition_number,requisition:r.requisition_number,event:r.purpose||"Approved requisition",isoDate:"",venue:"Event details not yet recorded",requester:r.requester_name,department:r.department,personnel:"—",releaseDate:"",status:"Ready for Preparation",canPrepare:r.can_prepare&&complete,items:complete?items:[]});
    }
    for(const d of deliveries){d.canPrepare=metadataMap.get(String(d.dbId))?.can_manage===true;}
    deliveries=[...ready,...deliveries];
    refresh();
  }
  function showLoadError(error) {
    const row = make("tr"); const cell = make("td", "Unable to load deliveries: " + error.message, "delivery-empty"); cell.colSpan=8; row.append(cell); $("deliveryTableBody").replaceChildren(row);
  }
  async function createDelivery(event) {
    event.preventDefault(); const d=preparationTarget; if(!d?.canPrepare||eventBusy)return;
    const submit=event.currentTarget.querySelector('[type="submit"]');
    eventBusy=true; submit.disabled=true;
    try {
      const type = $("deliveryPreparationType").value;

      if (!["Event", "Replenishment"].includes(type)) {
        throw new Error("Invalid preparation type.");
      }

      if (!event.currentTarget.checkValidity()) {
        event.currentTarget.reportValidity();
        return;
      }

      const isReplenishment = type === "Replenishment";

      if (
        isReplenishment &&
        !d.items.every(i => i.type === "Consumable")
      ) {
        throw new Error(
          "Replenishment supports consumable supplies only."
        );
      }

      const rpc = isReplenishment
        ? "prepare_replenishment_from_requisition"
        : "prepare_delivery_from_requisition";

      const args = isReplenishment
        ? {
            p_requisition_id: d.reqId,
            p_recipient_name:
              $("deliveryRecipientName").value.trim(),
            p_issuance_date:
              $("deliveryIssuanceDate").value,
            p_purpose:
              $("deliveryReplenishmentPurpose").value.trim(),
            p_remarks:
              $("deliveryRemarks").value.trim() || null
          }
        : {
            p_requisition_id: d.reqId,
            p_event_name:
              $("deliveryEventName").value.trim(),
            p_event_date:
              $("deliveryEventDate").value,
            p_venue:
              $("deliveryVenue").value.trim(),
            p_client_name:
              $("deliveryClientName").value.trim(),
            p_remarks:
              $("deliveryRemarks").value.trim() || null
          };

      const { data, error } =
        await supabase.rpc(rpc, args);
      if(error)throw error;
      if(!data?.success)throw new Error("Server did not confirm preparation.");
      $("createDeliveryModal").hidden=true; preparationTarget=null;
      try {await loadDeliveries();} catch(error){showLoadError(error); await deliveryMessage("Prepared successfully, but refresh failed: "+error.message);return;}
      await deliveryMessage(data.message||"Items prepared successfully.");
    } catch(error){await deliveryMessage("Unable to confirm preparation: "+error.message+". Refresh before retrying.");}
    finally {eventBusy=false;submit.disabled=false;}
  }
  async function loadProfile() {
    try {
      const {
        data: { user },
        error: authError
      } = await supabase.auth.getUser();

      if (authError || !user) return;

      const { data: profile, error } = await supabase
        .from("users")
        .select("first_name, last_name, role, department, is_active")
        .eq("id", user.id)
        .maybeSingle();

      if (error) {
        console.warn("Profile loading failed:", error.message);
        return;
      }

      const name = [
        profile?.first_name,
        profile?.last_name
      ].filter(Boolean).join(" ");

      currentUser = {
        name: name || user.email || "User"
      };

      canManageSupplierReturns = profile?.is_active === true && (
          profile.role === "Admin" ||
          profile.role === "Head Manager" ||
          (
            profile.role === "Department Staff" &&
            profile.department === "Operational"
          )
      );
      if (document.getElementById("newSupplierReturn")) document.getElementById("newSupplierReturn").hidden = !canManageSupplierReturns;
      $("userName").textContent = currentUser.name;
      $("userRole").textContent = profile?.role || "User";

      $("userAvatar").textContent = name
        ? name.split(" ").map((part) => part[0]).slice(0, 2).join("").toUpperCase()
        : "U";
    } catch (error) {
      console.warn("Unable to load user profile:", error);
    }
  }

  // CREATE DELIVERY EVENTS

  $("createDeliveryForm").addEventListener("submit",createDelivery);
  $("eventDeliveriesTab").addEventListener("click",()=>loadDeliveries().catch(showLoadError));

  // MODAL CLOSE BUTTONS

  [
    ["closeCreateDelivery", "createDeliveryModal"],
    ["cancelCreateDelivery", "createDeliveryModal"],
    ["closeDeliveryDetails", "deliveryDetailsModal"],
    ["closeUsageModal", "deliveryUsageModal"],
    ["cancelUsageModal", "deliveryUsageModal"],
    ["closeReturnModal", "deliveryReturnModal"],
    ["cancelReturnModal", "deliveryReturnModal"]
  ].forEach(([buttonId, modalId]) => {
    $(buttonId).addEventListener("click", () => close(modalId));
  });

  [
    "createDeliveryModal",
    "deliveryDetailsModal",
    "deliveryUsageModal",
    "deliveryReturnModal"
  ].forEach((id) => {
    $(id).addEventListener("click", (event) => {
      if (event.target === $(id)) {
        close(id);
      }
    });
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      for (const id of [
        "deliveryReturnModal",
        "deliveryUsageModal",
        "createDeliveryModal",
        "deliveryDetailsModal"
      ]) {
        if (!$(id).hidden) {
          close(id);
          break;
        }
      }
    }
  });

  // SEARCH AND FILTER EVENTS

  [
    "deliverySearch",
    "deliveryStatusFilter",
    "deliveryRequesterFilter",
    "deliveryDateFilter"
  ].forEach((id) => {
    $(id).addEventListener("input", refresh);
  });

  // NOTIFICATION DROPDOWN

  $("notif-btn")?.addEventListener("click", () => {
    $("notif-popover")?.classList.toggle("hidden");
  });

  // INITIALIZE PAGE

  refresh();
  loadProfile().then(()=>{if(!$("eventDeliveriesSection").hidden) return loadDeliveries();}).catch(showLoadError);
});
/* ==========================================
   DELIVERY MODULE TAB NAVIGATION
   ========================================== */

function switchDeliveryTab(tabName) {
    const supplierTab =
        document.getElementById("supplierReceivingTab");

    const eventTab =
        document.getElementById("eventDeliveriesTab");

    const supplierSection =
        document.getElementById("supplierReceivingSection");

    const eventSection =
        document.getElementById("eventDeliveriesSection");

    if (!supplierTab || !eventTab ||
        !supplierSection || !eventSection) {
        return;
    }

    const isSupplier = tabName === "supplier";
    const isReport = tabName === "reports";
    const isReturns = tabName === "returns";
    const reportTab = document.getElementById("deliveryReportsTab");
    const reportSection = document.getElementById("deliveryReportsSection");
    reportTab?.classList.toggle("active", isReport);
    reportTab?.setAttribute("aria-selected", String(isReport));
    if (reportSection) reportSection.hidden = !isReport;
    document.getElementById("supplierReturnsTab")?.classList.toggle("active", isReturns);
    document.getElementById("supplierReturnsTab")?.setAttribute("aria-selected", String(isReturns));
    const returnsSection = document.getElementById("supplierReturnsSection");
    if (returnsSection) returnsSection.hidden = !isReturns;

    supplierTab.classList.toggle("active", isSupplier);
    eventTab.classList.toggle("active", !isSupplier && !isReport && !isReturns);

    supplierTab.setAttribute("aria-selected", String(isSupplier));
    eventTab.setAttribute("aria-selected", String(!isSupplier && !isReport && !isReturns));

    supplierSection.hidden = !isSupplier;
    eventSection.hidden = isSupplier || isReport || isReturns;
}

document.addEventListener("DOMContentLoaded", () => {
    const supplierTab =
        document.getElementById("supplierReceivingTab");

    const eventTab =
        document.getElementById("eventDeliveriesTab");

    supplierTab?.addEventListener("click", () => {
        switchDeliveryTab("supplier");
    });

    eventTab?.addEventListener("click", () => {
        switchDeliveryTab("event");
    });

    document.getElementById("deliveryReportsTab")?.addEventListener("click", () => {
        switchDeliveryTab("reports");
        loadDeliveryReports();
    });

    document.getElementById("supplierReturnsTab")?.addEventListener("click", () => {
        switchDeliveryTab("returns");
        loadSupplierReturns();
    });
    // Display Supplier Receiving by default
    switchDeliveryTab("supplier");
});
/* ==========================================
   SUPPLIER RECEIVING — SUPABASE DATA
   ========================================== */

let supplierPurchaseOrders = [];
let receivingPendingPOIds = new Set();
let receivingPendingOnly = false;

function renderReceivingSummary() {
    const set = (id, value) => {
        const node = document.getElementById(id);
        if (node) node.textContent = String(value);
    };
    set("receivingTotalPO", supplierPurchaseOrders.length);
    set("receivingFullyReceived", supplierPurchaseOrders.filter(po => po.purchase_status === "Fully Received").length);
    set("receivingPartiallyReceived", supplierPurchaseOrders.filter(po => po.purchase_status === "Partially Received").length);
    set("receivingPendingInspections", receivingPendingReceiptCount);
    const note = document.getElementById("receivingSummaryNote");
    if (note) note.textContent = receivingPendingOnly
        ? "Showing purchase orders with pending goods inspections. Select Total Purchase Orders to clear."
        : "Live overview of approved purchase orders and goods receipts.";
}

let receivingPendingReceiptCount = 0;
async function loadReceivingPendingInspections() {
    receivingPendingPOIds = new Set();
    receivingPendingReceiptCount = 0;
    const poIds = supplierPurchaseOrders.map(po => po.po_id);
    if (!poIds.length) return;
    const { data, error } = await supabase.from("goods_receipts")
        .select("receipt_id, po_id")
        .in("po_id", poIds)
        .eq("inspection_status", "Pending")
        .in("receiving_status", ["Inspecting", "Lacking"]);
    if (error) throw error;
    receivingPendingReceiptCount = (data || []).length;
    receivingPendingPOIds = new Set((data || []).map(receipt => Number(receipt.po_id)));
}

document.addEventListener("click", event => {
    const card = event.target.closest("[data-summary-filter]");
    if (!card) return;
    const choice = card.dataset.summaryFilter;
    const statusFilter = document.getElementById("supplierReceivingStatusFilter");
    if (!statusFilter) return;
    receivingPendingOnly = choice === "pending";
    statusFilter.value = choice === "pending" || choice === "all" ? "" : choice;
    renderReceivingSummary();
    renderSupplierPurchaseOrders();
    document.getElementById("supplierReceivingTableBody")?.closest(".delivery-table-container")?.scrollIntoView({behavior:"smooth",block:"nearest"});
});



async function loadSupplierPurchaseOrders() {
    const tableBody =
        document.getElementById("supplierReceivingTableBody");

    if (!tableBody) return;

    tableBody.innerHTML = `
        <tr>
            <td colspan="7" class="delivery-empty">
                Loading purchase orders...
            </td>
        </tr>
    `;

    try {
        const data = await deliveryReadRPC("delivery_list_purchase_orders");

supplierPurchaseOrders = data.filter(po =>
    ["Ordered", "Partially Received", "Fully Received"]
        .includes(po.purchase_status)
);
// Retrieve ordered item quantities for each purchase order
const poIds = supplierPurchaseOrders.map(po => po.po_id);

if (poIds.length > 0) {
    const orderItems = (await deliveryReadOrderItems())
    .filter(item => poIds.includes(item.po_id));

    const quantityMap = new Map();

    (orderItems || []).forEach(item => {
        const current = quantityMap.get(item.po_id) || 0;

        quantityMap.set(
            item.po_id,
            current + Number(item.quantity_ordered || 0)
        );
    });

    supplierPurchaseOrders = supplierPurchaseOrders.map(po => ({
        ...po,
        total_items: quantityMap.get(po.po_id) || 0
    }));
}
        try {
            await loadReceivingPendingInspections();
        } catch (inspectionError) {
            console.error("Unable to load inspection summary:", inspectionError);
            const note = document.getElementById("receivingSummaryNote");
            if (note) note.textContent = "Purchase orders loaded, but pending inspections could not be counted.";
        }
        renderReceivingSummary();
        renderSupplierPurchaseOrders();

        console.log(
            "Supplier Purchase Orders:",
            supplierPurchaseOrders
        );

    } catch (error) {
        console.error(
            "Unable to load supplier purchase orders:",
            error
        );

        tableBody.innerHTML = `
            <tr>
                <td colspan="7" class="delivery-empty">
                    Unable to load purchase orders.
                </td>
            </tr>
        `;
    }
}

document.addEventListener("DOMContentLoaded", () => {
    loadSupplierPurchaseOrders();
});
/* ==========================================
   SUPPLIER RECEIVING TABLE RENDERING
   ========================================== */

function renderSupplierPurchaseOrders() {
    const tableBody = document.getElementById(
        "supplierReceivingTableBody"
    );

    const countLabel = document.getElementById(
        "supplierReceivingCount"
    );

    const search = document.getElementById(
        "supplierReceivingSearch"
    )?.value.toLowerCase().trim() || "";

    const status = document.getElementById(
        "supplierReceivingStatusFilter"
    )?.value || "";

    if (!tableBody) return;

    const filtered = supplierPurchaseOrders.filter(po => {
        const matchesSearch =
            String(po.po_number || "")
                .toLowerCase()
                .includes(search);

        const matchesStatus =
            !status || po.purchase_status === status;

        const matchesPending = !receivingPendingOnly || receivingPendingPOIds.has(Number(po.po_id));
        return matchesSearch && matchesStatus && matchesPending;
    });

    const pageRows = paginateDeliveryRecords(
        "receiving",
        filtered,
        "supplierReceivingCount",
        "purchase orders",
        renderSupplierPurchaseOrders,
        JSON.stringify([search, status, receivingPendingOnly])
    );

    if (filtered.length === 0) {
        tableBody.innerHTML = `
            <tr>
                <td colspan="7" class="delivery-empty">
                    No purchase orders found.
                </td>
            </tr>
        `;
        return;
    }

    tableBody.innerHTML = pageRows.map(po => {
        const date = po.purchase_date
            ? new Date(`${po.purchase_date}T00:00:00`)
                .toLocaleDateString("en-PH")
            : "—";

        const amount = Number(po.total_amount || 0)
            .toLocaleString("en-PH", {
                style: "currency",
                currency: "PHP"
            });

        const statusText = po.purchase_status || "Unknown";

        const statusClass = {
            "Ordered": "delivery-status-released",
            "Partially Received": "delivery-status-ready-for-release",
            "Fully Received": "delivery-status-completed"
        }[statusText] || "";

        return `
            <tr>
                <td>PO-${po.po_id}</td>
<td>${po.supplier_name || "—"}</td>
                <td>${date}</td>
                <td>${po.total_items ?? 0} ${Number(po.total_items) === 1 ? "unit" : "units"}</td>
                <td>${amount}</td>
                <td>
                    <span class="delivery-status ${statusClass}">
                        ${statusText}
                    </span>
                </td>
                <td>
                    <button
                        type="button"
                        class="delivery-view-btn"
                        data-receiving-po="${po.po_id}">
                        View
                    </button>
                </td>
            </tr>
        `;
    }).join("");
}

document.addEventListener("DOMContentLoaded", () => {
    document.getElementById("supplierReceivingSearch")
        ?.addEventListener("input", renderSupplierPurchaseOrders);

    document.getElementById("supplierReceivingStatusFilter")
        ?.addEventListener("change", () => {
            receivingPendingOnly = false;
            renderReceivingSummary();
            renderSupplierPurchaseOrders();
        });
});
/* ==========================================
   SUPPLIER PURCHASE ORDER DETAILS
   ========================================== */



/* ==========================================
   SUPPLIER PO DETAILS — PITAKE DESIGN
   ========================================== */

document.addEventListener("click", async event => {
    const overlay = document.getElementById("supplierPODetailsOverlay");

    if (event.target.closest("#closeSupplierPODetails")) {
        if (overlay) overlay.hidden = true;
        return;
    }

    const viewButton = event.target.closest("[data-receiving-po]");
    if (!viewButton) return;

    const poId = Number(viewButton.dataset.receivingPo);
    const po = supplierPurchaseOrders.find(order => order.po_id === poId);

    if (!po) return;

    const title = document.getElementById("supplierPODetailsTitle");
    const content = document.getElementById("supplierPODetailsContent");
    const footer = document.getElementById("supplierPOFooter");

    if (!overlay || !title || !content || !footer) return;

    const money = value => Number(value || 0).toLocaleString(
        "en-PH",
        { style: "currency", currency: "PHP" }
    );

    // Escape text before inserting into HTML
    const escapeHTML = value => String(value ?? "").replace(
        /[&<>"']/g,
        char => ({
            "&": "&amp;",
            "<": "&lt;",
            ">": "&gt;",
            '"': "&quot;",
            "'": "&#39;"
        })[char]
    );

    title.textContent = po.po_number;

    const status = po.purchase_status || "Unknown";
    const isComplete = status === "Fully Received";

    const fields = [
        ["Supplier", po.supplier_name || "—"],
        ["Purchase Date", po.purchase_date || "—"],
        ["Ordered Units", `${po.total_items ?? 0} ${Number(po.total_items) === 1 ? "unit" : "units"}`],
        ["Purchase Status", status]
    ];

    content.innerHTML = `
        <div class="supplier-po-summary">
            <div class="supplier-po-summary-top">
                <span class="supplier-po-small-label">
                    TOTAL PURCHASE AMOUNT
                </span>
                <span class="supplier-po-status ${isComplete ? "is-complete" : ""}">
                    ${escapeHTML(status)}
                </span>
            </div>
            <div class="supplier-po-amount">${money(po.total_amount)}</div>
        </div>

        <div class="supplier-po-info-grid">
            ${fields.map(([label, value]) => `
                <div>
                    <span class="supplier-po-info-label">${escapeHTML(label)}</span>
                    <div class="supplier-po-info-value">${escapeHTML(value)}</div>
                </div>
            `).join("")}
        </div>

        <div class="supplier-po-products">
            <div class="supplier-po-section-heading">
                <h4>Ordered Products</h4>
                <p>Purchase order item details</p>
            </div>
            <div id="supplierPOProductList">
                <p>Loading ordered products...</p>
            </div>
        </div>

        <section class="supplier-po-products" aria-label="Receiving History">
            <div class="supplier-po-section-heading">
                <h4>Receiving History</h4>
                <p>Recorded deliveries and quality inspection results</p>
            </div>
            <div id="supplierPOReceivingHistory" aria-live="polite">
                <p>Loading receiving history...</p>
            </div>
        </section>
    `;

    footer.replaceChildren();

    let hasRemainingQuantity = false;
    let receivingCheckFailed = false;

    try {
        const orderItems = (await deliveryReadOrderItems())
            .filter(item => String(item.po_id) === String(poId));

        const { data: receipts, error: receiptError } =
            await supabase
                .from("goods_receipts")
                .select("receipt_id, inspection_status")
                .eq("po_id", poId);

        if (receiptError) throw receiptError;

        const receiptMap = new Map(
            (receipts || []).map(r => [
                String(r.receipt_id), r
            ])
        );

        const committed = new Map();

        if (receiptMap.size > 0) {
            const { data: receiptItems, error: itemError } =
                await supabase
                    .from("goods_receipt_items")
                    .select("receipt_id, po_item_id, quantity_received, quantity_accepted")
                    .in("receipt_id", [...receiptMap.keys()]);

            if (itemError) throw itemError;

            for (const item of receiptItems || []) {
                const receipt = receiptMap.get(
                    String(item.receipt_id)
                );

                const quantity =
                    receipt.inspection_status === "Completed"
                        ? Number(item.quantity_accepted || 0)
                        : Number(item.quantity_received || 0);

                const key = String(item.po_item_id);

                committed.set(
                    key,
                    (committed.get(key) || 0) + quantity
                );
            }
        }

        if (!orderItems.length) {
            throw new Error("No purchase order items found.");
        }

        hasRemainingQuantity = orderItems.some(item =>
            Number(item.quantity_ordered) >
            (committed.get(String(item.po_item_id)) || 0)
        );

    } catch (error) {
        receivingCheckFailed = true;
        console.error("Receiving quantity check failed:", error);
    }

    if (title.textContent !== po.po_number) return;

    if (
        canManageSupplierReturns &&
        !receivingCheckFailed &&
        hasRemainingQuantity &&
        ["Ordered", "Partially Received"].includes(status)
    ) {
        const receiveButton = document.createElement("button");
        receiveButton.type = "button";
        receiveButton.className = "supplier-po-primary-btn";
        receiveButton.textContent = "Receive Items";
        receiveButton.dataset.receivePo = String(po.po_id);
        footer.appendChild(receiveButton);
    } else {
        const message = document.createElement("p");
        message.textContent = receivingCheckFailed
            ? "Unable to verify remaining quantities. Refresh and try again."
            : canManageSupplierReturns
                ? "No outstanding quantities to receive."
                : "View only — receiving and inspection require authorization.";
        message.style.textAlign = "center";
        message.style.color = "#987b70";
        footer.appendChild(message);
    }

    // Open the drawer before checking for pending inspections.
    // Otherwise the hidden-drawer guard below returns early.
    overlay.hidden = false;

    // Check whether this PO has a receipt awaiting inspection
    try {
        const { data: pendingReceipts, error: receiptError } =
            await supabase
                .from("goods_receipts")
                .select("receipt_id, receipt_number")
                .eq("po_id", poId)
                .in("receiving_status", ["Inspecting", "Lacking"])
                .eq("inspection_status", "Pending")
                .order("receipt_id", { ascending: false });

        if (receiptError) throw receiptError;

        // Avoid updating the drawer if another PO was selected
        if (overlay.hidden || title.textContent !== po.po_number) return;

        if (canManageSupplierReturns && pendingReceipts?.length) {
            const inspectButton = document.createElement("button");

            inspectButton.type = "button";
            inspectButton.className = "supplier-po-primary-btn";
            inspectButton.textContent =
                `Inspect Goods (${pendingReceipts.length})`;

            inspectButton.dataset.inspectReceipt =
                String(pendingReceipts[0].receipt_id);

            if (!receivingCheckFailed) {
                footer.querySelectorAll("p").forEach(p => p.remove());
            }

            footer.appendChild(inspectButton);
        }

    } catch (error) {
        console.error("Unable to load pending inspections:", error);
    }

    // Read-only history: no inventory or purchase order records are changed.
    const historyContainer = document.getElementById("supplierPOReceivingHistory");
    if (historyContainer) {
        try {
            const { data: receipts, error: historyError } = await supabase
                .from("goods_receipts")
                .select("receipt_id, receipt_number, received_date, receiving_status, inspection_status, remarks")
                .eq("po_id", poId)
                .order("receipt_id", { ascending: false });
            if (historyError) throw historyError;
            if (overlay.hidden || title.textContent !== po.po_number) return;

            const receiptIds = (receipts || []).map(r => r.receipt_id);
            let historyItems = [];
            if (receiptIds.length) {
                const { data, error } = await supabase
                    .from("goods_receipt_items")
                    .select(`receipt_id, quantity_received, quantity_accepted, quantity_rejected,
                        condition, rejection_reason, po_item_id`)
                    .in("receipt_id", receiptIds);
                if (error) throw error;
                historyItems = await deliveryAttachOrderItems(data || []);
            }
            if (overlay.hidden || title.textContent !== po.po_number) return;
            historyContainer.replaceChildren();
            if (!receipts?.length) {
                const empty = document.createElement("p");
                empty.textContent = "No goods receipts recorded yet.";
                historyContainer.appendChild(empty);
            }
            for (const receipt of receipts || []) {
                const card = document.createElement("article");
                card.className = "supplier-receiving-history-card";
                const heading = document.createElement("div");
                heading.className = "supplier-receiving-history-heading";
                const receiptName = document.createElement("strong");
                receiptName.textContent = receipt.receipt_number || `Receipt #${receipt.receipt_id}`;
                const state = document.createElement("span");
                state.textContent = `Inspection: ${receipt.inspection_status || "Pending"}`;
                heading.append(receiptName, state);
                const meta = document.createElement("p");
                const date = receipt.received_date ? new Date(receipt.received_date).toLocaleString("en-PH") : "Date unavailable";
                meta.textContent = `${date} · Receiving: ${receipt.receiving_status || "—"}`;
                card.append(heading, meta);
                for (const item of historyItems.filter(i => Number(i.receipt_id) === Number(receipt.receipt_id))) {
                    const received = Number(item.quantity_received || 0);
                    const accepted = Number(item.quantity_accepted || 0);
                    const rejected = Number(item.quantity_rejected || 0);
                    const detail = document.createElement("p");
                    detail.className = "supplier-receiving-history-item";
                    detail.textContent = `${item.purchase_order_items?.items?.item_name || "Product"}: Received ${received} · Accepted ${accepted} · Rejected ${rejected}`;
                    card.appendChild(detail);
                    if (item.rejection_reason) {
                        const reason = document.createElement("p");
                        reason.textContent = `Rejection reason: ${item.rejection_reason}`;
                        card.appendChild(reason);
                    }
                }
                if (receipt.remarks) {
                    const notes = document.createElement("p");
                    notes.textContent = `Remarks: ${receipt.remarks}`;
                    card.appendChild(notes);
                }
                historyContainer.appendChild(card);
            }
        } catch (error) {
            console.error("Unable to load receiving history:", error);
            if (!overlay.hidden && title.textContent === po.po_number) {
                historyContainer.textContent = "Unable to load receiving history. Check the console or database permissions.";
            }
        }
    }

    const productList = document.getElementById("supplierPOProductList");

    try {
        const data = (await deliveryReadOrderItems())
    .filter(item => String(item.po_id) === String(poId));

        // Prevent older requests from overwriting a newly selected PO
        if (overlay.hidden || title.textContent !== po.po_number) return;

        productList.replaceChildren();

        if (!data?.length) {
            productList.textContent = "No ordered products found.";
            return;
        }

        data.forEach(item => {
            const card = document.createElement("div");
            card.className = "supplier-po-product-card";

            const info = document.createElement("div");
            const name = document.createElement("div");
            const meta = document.createElement("div");
            const total = document.createElement("div");

            name.className = "supplier-po-product-name";
            name.textContent = item.items?.item_name || "Unknown Product";

            meta.className = "supplier-po-product-meta";
            meta.textContent =
                `Quantity: ${item.quantity_ordered}`;

            total.className = "supplier-po-product-total";
            total.textContent = "";

            info.append(name, meta);
            card.append(info, total);
            productList.appendChild(card);
        });

    } catch (error) {
        console.error("Unable to load PO products:", error);
        productList.textContent = "Unable to load ordered products.";
    }
});
/* ==========================================
   GOODS RECEIPT FORM
   ========================================== */

let selectedReceivingPO = null;
async function loadGoodsReceiptItems(poId) {
    const container = document.getElementById("goodsReceiptItemRows");
    if (!container) {
        console.error("Missing #goodsReceiptItemRows in delivery.html");
        return;
    }

    container.textContent = "Loading products and outstanding quantities...";
    const submitButton = document.getElementById("submitGoodsReceipt");
    if (submitButton) submitButton.disabled = true;

    try {
        const poItems = (await deliveryReadOrderItems())
    .filter(item => String(item.po_id) === String(poId));
        if (!poItems?.length) {
            container.textContent = "No products found for this purchase order.";
            return;
        }

        // Completed receipts count only accepted stock. Pending receipts
        // reserve their delivered quantities until inspection is finalized.
        const { data: receipts, error: receiptError } = await supabase
            .from("goods_receipts")
            .select("receipt_id, inspection_status")
            .eq("po_id", poId);
        if (receiptError) throw receiptError;

        const receiptById = new Map((receipts || []).map(receipt => [
            Number(receipt.receipt_id), receipt
        ]));
        const committedByPoItem = new Map();
        const receiptIds = [...receiptById.keys()];
        if (receiptIds.length) {
            const { data: receiptItems, error: itemError } = await supabase
                .from("goods_receipt_items")
                .select("receipt_id, po_item_id, quantity_received, quantity_accepted")
                .in("receipt_id", receiptIds);
            if (itemError) throw itemError;
            for (const row of receiptItems || []) {
                const receipt = receiptById.get(Number(row.receipt_id));
                if (!receipt) continue;
                const committed = receipt.inspection_status === "Completed"
                    ? Number(row.quantity_accepted || 0)
                    : Number(row.quantity_received || 0);
                const key = Number(row.po_item_id);
                committedByPoItem.set(key, (committedByPoItem.get(key) || 0) + committed);
            }
        }

        container.replaceChildren();
        for (const item of poItems) {
            const ordered = Number(item.quantity_ordered);
            const committed = committedByPoItem.get(Number(item.po_item_id)) || 0;
            const remaining = Math.max(0, ordered - committed);

            const card = document.createElement("div");
            card.className = "receiving-item-card";
            card.dataset.poItemId = String(item.po_item_id);

            const title = document.createElement("h4");
            title.textContent = item.items?.item_name || "Unknown Product";
            const description = document.createElement("p");
            description.textContent = `Ordered: ${ordered} | Previously accepted / awaiting inspection: ${committed} | Remaining: ${remaining}`;

            const receivedLabel = document.createElement("label");
            receivedLabel.textContent = "Quantity Received";
            const receivedInput = document.createElement("input");
            receivedInput.type = "number";
            receivedInput.min = "0";
            receivedInput.max = String(remaining);
            receivedInput.step = "1";
            receivedInput.value = "0";
            receivedInput.disabled = remaining === 0;
            receivedInput.className = "receiving-item-quantity";
            receivedLabel.appendChild(receivedInput);

            // Show the outstanding quantity as a message, not an input field.
            const lackingMessage = document.createElement("p");
            lackingMessage.className = "receiving-item-lacking";
            lackingMessage.setAttribute("aria-live", "polite");

            const updateLacking = () => {
                const value = receivedInput.value.trim();
                const received = Number(value);
                if (value === "" || !Number.isSafeInteger(received) ||
                    received < 0 || received > remaining) {
                    lackingMessage.textContent = `Enter a whole number from 0 to ${remaining}.`;
                    receivedInput.setCustomValidity(`Enter a quantity from 0 to ${remaining}`);
                    return;
                }

                const lacking = Math.max(0, remaining - received);
                lackingMessage.textContent = lacking > 0
                    ? `Lacking Quantity: ${lacking} unit${lacking === 1 ? "" : "s"}`
                    : "Lacking Quantity: 0 units — Complete";
                receivedInput.setCustomValidity("");
            };

            receivedInput.addEventListener("input", updateLacking);
            updateLacking();

            card.append(title, description, receivedLabel, lackingMessage);
            container.appendChild(card);
        }
    } catch (error) {
        console.error("Unable to load receipt products:", error);
        container.textContent = error.message || "Unable to load products.";
    } finally {
        if (submitButton) submitButton.disabled = false;
    }
}
document.addEventListener("click", event => {
    const receiveButton = event.target.closest("[data-receive-po]");

    if (receiveButton) {
        selectedReceivingPO = Number(receiveButton.dataset.receivePo);

        const po = supplierPurchaseOrders.find(
            order => order.po_id === selectedReceivingPO
        );

        if (!po) return;

        document.getElementById("goodsReceiptPO").textContent =
            `Purchase Order: ${po.po_number}`;

        document.getElementById("goodsReceiptRemarks").value = "";

        document.getElementById("goodsReceiptOverlay").hidden = false;

loadGoodsReceiptItems(selectedReceivingPO);
    }

    if (
        event.target.closest("#closeGoodsReceipt") ||
        event.target.closest("#cancelGoodsReceipt")
    ) {
        document.getElementById("goodsReceiptOverlay").hidden = true;
        selectedReceivingPO = null;
    }
});

/* ==========================================
   CREATE GOODS RECEIPT — SUPABASE
   ========================================== */


document.addEventListener("DOMContentLoaded", () => {
    const form = document.getElementById("goodsReceiptForm");
    const submitButton = document.getElementById("submitGoodsReceipt");
    if (!form || !submitButton) return;

    form.addEventListener("submit", async event => {
        event.preventDefault();
        if (!selectedReceivingPO || submitButton.disabled) return;

        const rows = [...document.querySelectorAll(
            "#goodsReceiptItemRows .receiving-item-card"
        )];
        if (!rows.length) {
            deliveryMessage("Products are still loading or none were found.");
            return;
        }

        const items = [];
        for (const row of rows) {
            const input = row.querySelector(".receiving-item-quantity");
            const value = input?.value.trim();
            const quantity = Number(value);
            if (value === "" || !Number.isSafeInteger(quantity) ||
                quantity < 0 || quantity > Number(input.max)) {
                deliveryMessage("Enter a valid quantity for each product.");
                input?.focus();
                return;
            }
            if (quantity > 0) {
                items.push({
                    po_item_id: Number(row.dataset.poItemId),
                    quantity_received: quantity
                });
            }
        }
        if (!items.length) {
            deliveryMessage("Enter a quantity greater than zero for at least one product.");
            return;
        }

        const remarks = document.getElementById("goodsReceiptRemarks")?.value.trim() || null;
        const poId = selectedReceivingPO;
        submitButton.disabled = true;
        submitButton.textContent = "Creating Receipt...";
        try {
            const { data: receiptId, error } = await supabase.rpc(
                "create_multi_item_goods_receipt",
                
                { p_po_id: poId, p_items: items, p_remarks: remarks }
            );
            if (error) throw error;
            if (!receiptId) throw new Error("Receipt was not created.");

            // Set the receipt status to Lacking when ordered units remain missing.
            const { data: receivingStatus, error: statusError } = await supabase.rpc(
                "update_goods_receipt_lacking_status",
                { p_receipt_id: receiptId }
            );
            if (statusError) {
                // Receipt creation already succeeded: do not retry creating it.
                throw new Error(`Receipt ${receiptId} was created, but its status could not be updated: ${statusError.message}`);
            }
            console.log("Receiving status:", receivingStatus);
            document.getElementById("goodsReceiptOverlay").hidden = true;
            document.getElementById("supplierPODetailsOverlay").hidden = true;
            selectedReceivingPO = null;
            await loadSupplierPurchaseOrders();
            deliveryMessage(`Goods receipt GR-${String(receiptId).padStart(6, "0")} created. Inspect the goods before stock is added.`);
        } catch (error) {
            console.error("Goods receipt creation failed:", error);
            deliveryMessage(error.message || "Unable to create goods receipt.");
        } finally {
            submitButton.disabled = false;
            submitButton.textContent = "Create Goods Receipt";
        }
    });
});


/* ==========================================
   GOODS INSPECTION MODAL CONTROLS
   ========================================== */

let selectedInspectionReceipt = null;

const inspectionOverlay =
    document.getElementById("goodsInspectionOverlay");

const inspectionForm =
    document.getElementById("goodsInspectionForm");

function closeGoodsInspectionModal() {
    if (!inspectionOverlay) return;

    inspectionOverlay.hidden = true;
    selectedInspectionReceipt = null;
    inspectionForm?.reset();
}

document.getElementById("closeGoodsInspection")
    ?.addEventListener("click", closeGoodsInspectionModal);

document.getElementById("cancelGoodsInspection")
    ?.addEventListener("click", closeGoodsInspectionModal);

inspectionOverlay?.addEventListener("click", (event) => {
    if (event.target === inspectionOverlay) {
        closeGoodsInspectionModal();
    }
});

function openGoodsInspectionModal(receipt) {
    if (!inspectionOverlay || !inspectionForm) return;
    selectedInspectionReceipt = receipt;
    inspectionForm.reset();
    document.getElementById("goodsInspectionReceipt").textContent = receipt.receipt_number;
    const container = document.getElementById("goodsInspectionItemRows");
    if (!container) {
        deliveryMessage("Missing goodsInspectionItemRows in delivery.html.");
        return;
    }
    container.replaceChildren();

    for (const item of receipt.items) {
        const card = document.createElement("div");
        card.className = "inspection-item-card";
        card.dataset.receiptItemId = String(item.receipt_item_id);
        const title = document.createElement("h4");
        title.textContent = item.item_name;
        const info = document.createElement("p");
        const lacking = Math.max(0, item.quantity_ordered - item.quantity_received);
        info.textContent = `Ordered: ${item.quantity_ordered} | Received: ${item.quantity_received} | Lacking: ${lacking}`;
        if (lacking > 0) {
            info.style.color = "#9b2635";
            info.style.fontWeight = "600";
        }
        const fields = document.createElement("div");
        fields.className = "inspection-item-fields";

        const addField = (labelText, field) => {
            const label = document.createElement("label");
            label.textContent = labelText;
            label.appendChild(field);
            fields.appendChild(label);
        };
        const accepted = document.createElement("input");
        accepted.type = "number";
        accepted.className = "inspection-accepted";
        accepted.min = "0";
        accepted.max = String(item.quantity_received);
        accepted.step = "1";
        accepted.value = String(item.quantity_received);
        accepted.required = true;
        addField("Accepted Quantity", accepted);

        const rejected = document.createElement("input");
        rejected.type = "number";
        rejected.className = "inspection-rejected";
        rejected.min = "0";
        rejected.max = String(item.quantity_received);
        rejected.step = "1";
        rejected.value = "0";
        rejected.required = true;
        addField("Rejected Quantity", rejected);

        const condition = document.createElement("select");
        condition.className = "inspection-condition";
        for (const option of ["Good", "Damaged", "Defective", "Incomplete"]) {
            condition.add(new Option(option, option));
        }
        addField("Condition", condition);

        const reason = document.createElement("textarea");
        reason.className = "inspection-reason";
        reason.rows = 2;
        addField("Rejection Reason (required if rejected)", reason);
        card.append(title, info, fields);
        container.appendChild(card);
    }
    inspectionOverlay.hidden = false;
}

/* ==========================================
   OPEN GOODS INSPECTION FROM RECEIPT
   ========================================== */

document.addEventListener("click", async (event) => {
    const inspectButton = event.target.closest(
        "[data-inspect-receipt]"
    );

    if (!inspectButton) return;

    const receiptId = Number(
        inspectButton.dataset.inspectReceipt
    );

    if (!Number.isSafeInteger(receiptId) || receiptId <= 0) return;

    inspectButton.disabled = true;
    const originalText = inspectButton.textContent;
    inspectButton.textContent = "Loading inspection...";

    try {
        // Retrieve the receipt and verify its status
        const { data: receipt, error: receiptError } =
            await supabase
                .from("goods_receipts")
                .select("receipt_id, receipt_number, receiving_status, inspection_status")
                .eq("receipt_id", receiptId)
                .single();

        if (receiptError) throw receiptError;

        if (receipt.inspection_status !== "Pending" ||
            !["Inspecting", "Lacking"].includes(receipt.receiving_status)) {
            throw new Error(
                "This goods receipt is no longer awaiting inspection."
            );
        }

        // Retrieve the received item and its product name
        const { data: receiptItems, error: itemsError } =
            await supabase
                .from("goods_receipt_items")
                .select(`
                    receipt_item_id, quantity_received, po_item_id
                `)
                .eq("receipt_id", receiptId);

        if (itemsError) throw itemsError;

        if (!receiptItems?.length) {
            throw new Error("No products found in this receipt.");
        }

        openGoodsInspectionModal({
            receipt_id: receipt.receipt_id,
            receipt_number: receipt.receipt_number,
            items: (await deliveryAttachOrderItems(receiptItems)).map(item => ({
                receipt_item_id: item.receipt_item_id,
                quantity_received: Number(item.quantity_received),
                quantity_ordered: Number(item.purchase_order_items?.quantity_ordered ?? 0),
                item_name: item.purchase_order_items?.items?.item_name || "Unknown Product"
            }))
        });

        // Hide the PO details drawer while inspecting
        const drawer = document.getElementById(
            "supplierPODetailsOverlay"
        );

        if (drawer) drawer.hidden = true;

    } catch (error) {
        console.error("Unable to open inspection:", error);

        // Temporary error display until the branded message is added
        const message = document.createElement("p");
        message.textContent =
            error.message || "Unable to load inspection.";

        message.style.color = "#9b2635";
        message.style.marginTop = "10px";

        inspectButton.parentElement?.appendChild(message);

    } finally {
        inspectButton.disabled = false;
        inspectButton.textContent = originalText;
    }
});

/* ==========================================
   FINALIZE GOODS INSPECTION
   ========================================== */

inspectionForm?.addEventListener("submit", async event => {
    event.preventDefault();
    if (!selectedInspectionReceipt) return;
    const rows = [...document.querySelectorAll(
        "#goodsInspectionItemRows .inspection-item-card"
    )];
    if (!rows.length) return;
    const items = [];
    for (const row of rows) {
        const acceptedInput = row.querySelector(".inspection-accepted");
        const rejectedInput = row.querySelector(".inspection-rejected");
        const accepted = Number(acceptedInput.value);
        const rejected = Number(rejectedInput.value);
        const received = Number(acceptedInput.max);
        const condition = row.querySelector(".inspection-condition").value;
        const reason = row.querySelector(".inspection-reason").value.trim();
        if (!Number.isSafeInteger(accepted) || !Number.isSafeInteger(rejected) ||
            acceptedInput.value.trim() === "" || rejectedInput.value.trim() === "" ||
            accepted < 0 || rejected < 0 || accepted + rejected !== received) {
            deliveryMessage("Accepted and rejected quantities must total the received quantity for every product.");
            return;
        }
        if (rejected > 0 && !reason) {
            deliveryMessage("Enter a rejection reason for every rejected product.");
            return;
        }
        items.push({
            receipt_item_id: Number(row.dataset.receiptItemId),
            accepted, rejected, condition,
            rejection_reason: reason || null
        });
    }

    const submitButton = document.getElementById("submitGoodsInspection");
    if (submitButton.disabled) return;
    submitButton.disabled = true;
    submitButton.textContent = "Finalizing...";
    try {
        const { error } = await supabase.rpc(
            "finalize_multi_item_goods_inspection",
            { p_receipt_id: selectedInspectionReceipt.receipt_id, p_items: items }
        );
        if (error) throw error;
        closeGoodsInspectionModal();
        await loadSupplierPurchaseOrders();
        await loadSupplierReturns();
        deliveryMessage("Inspection finalized. Accepted quantities were added to inventory. Incomplete deliveries remain marked Lacking.");
    } catch (error) {
        console.error("Unable to finalize inspection:", error);
        deliveryMessage(error.message || "Unable to finalize inspection.");
    } finally {
        submitButton.disabled = false;
        submitButton.textContent = "Finalize Inspection";
    }
});


/* ==========================================
   SUPPLIER DELIVERY REPORTS — READ ONLY
   ========================================== */
let reportExportRows = [];
let reportLoading = false;
const reportNode = id => document.getElementById(id);
const reportNumber = value => Number(value || 0);
const reportText = value => String(value ?? "");

async function fetchReportPages(table, columns, configure = q => q) {
    const result = [];
    for (let offset = 0; ; offset += 1000) {
        const { data, error } = await configure(supabase.from(table).select(columns))
            .range(offset, offset + 999);
        if (error) throw error;
        result.push(...(data || []));
        if (!data || data.length < 1000) break;
    }
    return result;
}

async function loadDeliveryReports() {
    if (reportLoading) {
        reportReloadPending = true;
        return;
    }

    clearTimeout(reportFilterTimer);
    reportReloadPending = false;
    reportLoading = true;
    reportDataReady = false;
    reportExportRows = [];

    setReportExportEnabled(false);

    const message = reportNode("reportMessage");

    renderSupplierReportTable([], "Loading supplier reports...");

    paginateDeliveryRecords(
        "reports",
        [],
        "supplierReportCount",
        "receipt item records",
        renderSupplierReportPage,
        "loading"
    );

    for (const id of [
        "reportReceived",
        "reportAccepted",
        "reportRejected",
        "reportOutstanding"
    ]) {
        if (reportNode(id)) {
            reportNode(id).textContent = "-";
        }
    }
    const refresh = reportNode("reportRefresh");
    if (refresh) refresh.disabled = true;
    if (message) message.textContent = "Loading delivery reports...";
    try {
        const from = reportNode("reportFrom")?.value || "";
        const to = reportNode("reportTo")?.value || "";
        const supplierFilter = reportNode("reportSupplier")?.value || "";
        if (from && to && from > to) throw new Error("From date must be on or before To date.");
        const orders = await deliveryReadRPC("delivery_list_purchase_orders");
const suppliers = [...new Map(
    orders.map(o => [
        String(o.supplier_id),
        {
            supplier_id: o.supplier_id,
            supplier_name: o.supplier_name
        }
    ])
).values()];
        const supplierMap = new Map(suppliers.map(s => [String(s.supplier_id), s.supplier_name]));
        const supplierSelect = reportNode("reportSupplier");
        if (supplierSelect) {
            const selected = supplierSelect.value;
            supplierSelect.replaceChildren(new Option("All suppliers", ""));
            suppliers.slice().sort((a,b) => reportText(a.supplier_name).localeCompare(reportText(b.supplier_name)))
                .forEach(s => supplierSelect.add(new Option(s.supplier_name, s.supplier_id)));
            supplierSelect.value = selected;
        }
        const eligible = orders.filter(o => !supplierFilter || String(o.supplier_id) === supplierFilter);
        const orderMap = new Map(eligible.map(o => [String(o.po_id), o]));
        const poIds = eligible.map(o => o.po_id);
        let orderItems = [], receipts = [], receiptItems = [];
        if (poIds.length) {
            // Fetch all order lines, even outside the report date range, for accurate outstanding balances.
            orderItems = (await deliveryReadOrderItems()).filter(i => poIds.includes(i.po_id));
            receipts = await fetchReportPages("goods_receipts", "receipt_id, receipt_number, po_id, received_date, inspection_status", q => q.in("po_id", poIds));
            if (receipts.length) {
                receiptItems = await fetchReportPages("goods_receipt_items", "receipt_id, po_item_id, quantity_received, quantity_accepted, quantity_rejected", q => q.in("receipt_id", receipts.map(r => r.receipt_id)));
            }
        }
        const itemMap = new Map(orderItems.map(i => [String(i.po_item_id), i]));
        const receiptMap = new Map(receipts.map(r => [String(r.receipt_id), r]));
        const itemIds = [...new Set(orderItems.map(i => i.item_id).filter(x => x != null))];
        const products = itemIds.length ? await fetchReportPages("items", "item_id, item_name", q => q.in("item_id", itemIds)) : [];
        const productMap = new Map(products.map(i => [String(i.item_id), i.item_name]));
        const acceptedByPOItem = new Map();
        for (const item of receiptItems) {
            const receipt = receiptMap.get(String(item.receipt_id));
            if (receipt?.inspection_status === "Completed") {
                const key = String(item.po_item_id);
                acceptedByPOItem.set(key, (acceptedByPOItem.get(key) || 0) + reportNumber(item.quantity_accepted));
            }
        }
        const outstanding = orderItems.reduce((total, item) => total + Math.max(0,
            reportNumber(item.quantity_ordered) - (acceptedByPOItem.get(String(item.po_item_id)) || 0)), 0);
        const rows = receiptItems.flatMap(line => {
            const receipt = receiptMap.get(String(line.receipt_id));
            const poItem = itemMap.get(String(line.po_item_id));
            const po = receipt && orderMap.get(String(receipt.po_id));
            if (!receipt || !po || !poItem) return [];
            const date = reportText(receipt.received_date).slice(0, 10);
            if (from && date < from || to && date > to) return [];
            const completed = receipt.inspection_status === "Completed";
            return [{
                receipt: receipt.receipt_number || `Receipt #${receipt.receipt_id}`,
                date, po: po.po_number || `PO #${po.po_id}`,
                supplier: supplierMap.get(String(po.supplier_id)) || `Supplier #${po.supplier_id}`,
                product: productMap.get(String(poItem.item_id)) || `Item #${poItem.item_id}`,
                received: reportNumber(line.quantity_received),
                accepted: completed ? reportNumber(line.quantity_accepted) : 0,
                rejected: completed ? reportNumber(line.quantity_rejected) : 0,
                inspection: receipt.inspection_status || "Pending"
            }];
        }).sort((a,b) => b.date.localeCompare(a.date) || a.po.localeCompare(b.po));
        reportExportRows = rows;
        const set = (id, value) => { if (reportNode(id)) reportNode(id).textContent = value.toLocaleString(); };
        set("reportReceived", rows.reduce((n,r) => n+r.received,0));
        set("reportAccepted", rows.reduce((n,r) => n+r.accepted,0));
        set("reportRejected", rows.reduce((n,r) => n+r.rejected,0));
        set("reportOutstanding", outstanding);
        reportAppliedFilter = JSON.stringify([
            from,
            to,
            supplierFilter
        ]);

        reportAppliedDescription =
            `Receipt dates: ${from || "Any"} to ${to || "Any"} | ` +
            `Supplier: ${supplierFilter
                ? supplierMap.get(String(supplierFilter)) || supplierFilter
                : "All suppliers"}`;

        reportDataReady = true;

        renderSupplierReportPage();

        if (message) {
            message.textContent = reportAppliedDescription;
        }
    } catch (error) {
        console.error("Delivery reports error:", error);
        reportExportRows = [];
        reportDataReady = false;

        renderSupplierReportTable(
            [],
            "Unable to load supplier reports."
        );

        if (reportNode("supplierReportCount")) {
            reportNode("supplierReportCount").textContent =
                "Records unavailable";
        }
        if (message) message.textContent = `Unable to load report: ${error.message || error}`;
    } finally {
        reportLoading = false;
        if (refresh) refresh.disabled = false;

        if (reportReloadPending) {
            reportReloadPending = false;
            reportDataReady = false;

            setReportExportEnabled(false);
            scheduleSupplierReportRefresh();
        } else {
            setReportExportEnabled(
                reportDataReady && reportExportRows.length > 0
            );
        }
    }
}

function exportSupplierReportCSV() {
    if (reportLoading || !reportDataReady ||
        !reportExportRows.length) return;
    const fields = ["receipt","date","po","supplier","product","received","accepted","rejected","inspection"];
    const escapeCSV = value => '"' + reportText(value).replace(/"/g, '""') + '"';
    const csv = [fields.map(escapeCSV).join(","), ...reportExportRows.map(row => fields.map(key => escapeCSV(row[key])).join(","))].join("\r\n");
    const url = URL.createObjectURL(new Blob(["\uFEFF", csv], {type:"text/csv;charset=utf-8"}));
    const anchor = document.createElement("a");
    anchor.href = url; anchor.download = "PITAKE_supplier_delivery_report.csv";
    document.body.append(anchor); anchor.click(); anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}
document.addEventListener("DOMContentLoaded", () => {
    for (const id of [
        "reportFrom",
        "reportTo",
        "reportSupplier"
    ]) {
        reportNode(id)?.addEventListener(
            "change",
            scheduleSupplierReportRefresh
        );
    }
    reportNode("reportCSV")?.addEventListener("click", exportSupplierReportCSV);
    reportNode("reportPrint")?.addEventListener("click", printFullSupplierReport);
});


/* ==========================================
   SUPPLIER RETURNS — rejected goods only
   ========================================== */
const srEl = id => document.getElementById(id);
let srRejected = [];
let srReturns = [];
let srBusy = false;
let srLoadToken = 0;
const srEsc = v => String(v ?? "").replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

/* SUPPLIER RETURNS UI V2 */

let srTableLoadVersion = 0;
let srTableLoading = false;
let srTableLoaded = false;

async function loadSupplierReturns() {
    const token = ++srTableLoadVersion;
    const msg = srEl("supplierReturnsMessage");
    const refresh = srEl("refreshSupplierReturns");
    const rows = srEl("supplierReturnsRows");

    srTableLoading = true;
    srTableLoaded = false;

    if (refresh) refresh.disabled = true;
    if (msg) msg.textContent = "Loading supplier returns...";

    if (rows) {
        rows.innerHTML = `
            <tr>
                <td colspan="8" class="delivery-empty">
                    Loading supplier returns...
                </td>
            </tr>
        `;
    }

    paginateDeliveryRecords(
        "returns",
        [],
        "supplierReturnsCount",
        "supplier returns",
        renderSupplierReturns,
        "loading"
    );

    try {
        const data = await fetchReportPages(
            "supplier_returns",
            "return_id, return_number, receipt_item_id, " +
            "quantity_returned, reason, status, remarks, created_at, " +
            "goods_receipt_items (receipt_id, po_item_id, " +
            "goods_receipts (receipt_number))",
            q => q.order("return_id", {ascending:false})
        );

        const returnOrderItems = await deliveryReadOrderItems();
const returnOrderMap = new Map(
    returnOrderItems.map(i => [String(i.po_item_id), i])
);
for (const row of data) {
    if (row.goods_receipt_items) {
        row.goods_receipt_items.purchase_order_items =
            returnOrderMap.get(String(row.goods_receipt_items.po_item_id)) || null;
    }
}

const totals = new Map();
        const ids = data.map(row => row.return_id);

        let progressAvailable = true;

        try {
            for (let i = 0; i < ids.length; i += 100) {
                const batch = ids.slice(i, i + 100);

                const replacements = await fetchReportPages(
                    "supplier_return_replacements",
                    "replacement_id, return_id, quantity_replaced",
                    q => q.in("return_id", batch)
                          .order("replacement_id")
                );

                for (const replacement of replacements) {
                    const key = String(replacement.return_id);

                    totals.set(
                        key,
                        (totals.get(key) || 0) +
                        Number(replacement.quantity_replaced)
                    );
                }
            }
        } catch (progressError) {
            progressAvailable = false;

            console.error(
                "Unable to load replacement progress:",
                progressError
            );
        }

        if (token !== srTableLoadVersion) return;

        srReturns = data.map(row => ({
            ...row,
            verified_quantity: progressAvailable
                ? totals.get(String(row.return_id)) || 0
                : null
        }));

        srTableLoading = false;
        srTableLoaded = true;

        renderSupplierReturns();

        if (msg) {
            msg.textContent = progressAvailable
                ? ""
                : "Replacement progress is currently unavailable.";
        }

    } catch (error) {
        if (token !== srTableLoadVersion) return;

        srReturns = [];
        srTableLoaded = false;

        console.error("Supplier returns:", error);

        if (msg) {
            msg.textContent =
                `Unable to load supplier returns: ${error.message}`;
        }

        if (rows) {
            rows.innerHTML = `
                <tr>
                    <td colspan="8" class="delivery-empty">
                        Unable to load supplier returns.
                    </td>
                </tr>
            `;
        }

        for (const id of [
            "returnPending",
            "returnReturned",
            "returnAwaiting",
            "returnCompleted"
        ]) {
            if (srEl(id)) srEl(id).textContent = "-";
        }

        if (srEl("supplierReturnsCount")) {
            srEl("supplierReturnsCount").textContent =
                "Records unavailable";
        }

    } finally {
        if (token === srTableLoadVersion) {
            srTableLoading = false;
            if (refresh) refresh.disabled = false;
        }
    }
}
function renderSupplierReturns() {
    if (srTableLoading || !srTableLoaded) return;
    const filter = srEl("supplierReturnStatusFilter")?.value || "";
    const rows = srEl("supplierReturnsRows");
    if (!rows) return;
    for (const [id, status] of [["returnPending","Pending"],["returnReturned","Returned"],["returnAwaiting","Awaiting Replacement"],["returnCompleted","Completed"]]) {
        if (srEl(id)) srEl(id).textContent = srReturns.filter(r=>r.status===status).length;
    }
    const filtered = srReturns.filter(
        r => !filter || r.status === filter
    );

    const visible = paginateDeliveryRecords(
        "returns",
        filtered,
        "supplierReturnsCount",
        "supplier returns",
        renderSupplierReturns,
        filter
    );
    rows.replaceChildren();
    if (!visible.length) { const tr=document.createElement('tr'); const td=document.createElement('td'); td.colSpan=8;td.className='delivery-empty';td.textContent='No supplier returns found.';tr.append(td);rows.append(tr);return; }
    for (const r of visible) {
        const tr=document.createElement('tr');
        const item = r.goods_receipt_items;
        const values = [
            r.return_number,
            item?.goods_receipts?.receipt_number ||
                (item?.receipt_id
                    ? `Receipt #${item.receipt_id}`
                    : "\u2014"),
            item?.purchase_order_items?.items?.item_name,
            r.quantity_returned,
            r.reason
        ];

        for (const value of values) {
            const td = document.createElement("td");
            td.textContent = String(value ?? "\u2014");
            tr.append(td);
        }

        // Replacement progress from actual verification records.
        const progressCell = document.createElement("td");
        const progress = document.createElement("div");

        progress.className = "delivery-replacement-progress";

        const label = document.createElement("span");
        label.className = "delivery-progress-label";

        const returned = Number(r.quantity_returned);
        const verified = r.verified_quantity;

        if (verified === null) {
            label.textContent = "Unavailable";
            progress.append(label);
        } else {
            const outstanding = returned - verified;

            const consistent =
                Number.isSafeInteger(verified) &&
                Number.isSafeInteger(returned) &&
                returned > 0 &&
                verified >= 0 &&
                verified <= returned &&
                (r.status !== "Completed" ||
                    outstanding === 0);

            if (!consistent) {
                label.textContent = "Needs verification";
                label.classList.add("progress-warning");
                progress.append(label);
            } else {
                label.textContent =
                    `${verified}/${returned} verified`;

                const track = document.createElement("div");
                track.className = "delivery-progress-track";

                const fill = document.createElement("div");
                fill.className = "delivery-progress-fill";

                fill.style.width =
                    `${verified / returned * 100}%`;

                track.append(fill);

                const note = document.createElement("span");
                note.className = "delivery-progress-note";
                note.textContent = `${outstanding} outstanding`;

                if (outstanding > 0) {
                    label.classList.add("progress-warning");
                }

                progress.append(label, track, note);
            }
        }

        progressCell.append(progress);
        tr.append(progressCell);

        // Inventory-style status badge.
        const statusCell = document.createElement("td");
        const badge = document.createElement("span");

        const statusClasses = {
            "Pending": "delivery-status-pending",
            "Returned": "delivery-status-returned",
            "Awaiting Replacement":
                "delivery-status-awaiting-replacement",
            "Completed": "delivery-status-completed"
        };

        badge.className =
            "delivery-status " +
            (statusClasses[r.status] || "");

        badge.textContent = r.status || "Unknown";

        statusCell.append(badge);
        tr.append(statusCell);
        const action=document.createElement('td');
        const next = {'Pending':'Returned','Returned':'Awaiting Replacement'}[r.status];

        if (r.status === 'Awaiting Replacement' || r.status === 'Completed') {
            const group = document.createElement('div');
            group.className = 'replacement-action-group';

            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'delivery-secondary-btn';

            const editable =
                r.status === 'Awaiting Replacement' &&
                canManageSupplierReturns;

            btn.textContent = editable
                ? 'Verify Replacement'
                : 'View Replacements';

            btn.addEventListener('click', () => {
                openSupplierReplacement(r, editable);
            });

            group.append(btn);
            action.append(group);
            tr.append(action);
            rows.append(tr);
            continue;
        }
        if(next && canManageSupplierReturns){const btn=document.createElement('button');btn.type='button';btn.className='delivery-secondary-btn';btn.textContent=`Mark ${next}`;
          btn.addEventListener('click',async()=>{
            if(!await deliveryConfirm(`Change ${r.return_number} from ${r.status} to ${next}? This tracks return progress only; it does not receive replacement stock.`))return;
            btn.disabled=true;
            const {error}=await supabase.rpc('advance_supplier_return',{p_return_id:r.return_id,p_next_status:next});
            if(error){deliveryMessage(error.message);btn.disabled=false;}else await loadSupplierReturns();
          });action.append(btn);
        }else action.textContent=next?'View only':'Closed';
        tr.append(action);rows.append(tr);
    }
}
async function openSupplierReturnForm() {
    const modal=srEl('supplierReturnModal');
    const msg=srEl('returnFormMessage');
    if(!canManageSupplierReturns || srBusy)return;
    const token = ++srLoadToken;
    srRejected=[];
    srEl('supplierReturnForm').reset();
    srEl('returnRejectedItem').replaceChildren(new Option('Loading rejected items…',''));
    srEl('submitSupplierReturn').disabled=true;
    updateSupplierReturnQuantity();
    modal.hidden=false;
    msg.textContent='Loading eligible rejected items...';
    try {
        const [data, existing] = await Promise.all([
          fetchReportPages('goods_receipt_items', 'receipt_item_id, receipt_id, quantity_rejected, po_item_id, goods_receipts!inner (inspection_status, receipt_number)', q=>q.gt('quantity_rejected',0).eq('goods_receipts.inspection_status','Completed').order('receipt_item_id')),
          fetchReportPages('supplier_returns','receipt_item_id,quantity_returned',q=>q.order('return_id'))
        ]);
        if(token !== srLoadToken)return;
        const totals=new Map();
        for(const r of existing||[])totals.set(String(r.receipt_item_id),(totals.get(String(r.receipt_item_id))||0)+Number(r.quantity_returned));
        srRejected=(await deliveryAttachOrderItems(data||[])).map(r=>({...r, available:Math.max(0,Number(r.quantity_rejected)- (totals.get(String(r.receipt_item_id))||0))})).filter(r=>r.available>0);
        const sel=srEl('returnRejectedItem');sel.replaceChildren();
        if(!srRejected.length)sel.add(new Option('No eligible rejected items',''));
        for(const r of srRejected)sel.add(new Option(`${r.goods_receipts?.receipt_number || `Receipt ${r.receipt_id}`} — ${r.purchase_order_items?.items?.item_name || 'Product'} (${r.available} available)`,String(r.receipt_item_id)));
        updateSupplierReturnQuantity();
        msg.textContent=srRejected.length?'':'No rejected units available. Complete a supplier inspection with rejected goods first.';
        srEl('submitSupplierReturn').disabled=!srRejected.length;
    }catch(e){if(token !== srLoadToken)return;msg.textContent=`Unable to load rejected items: ${e.message}`;srEl('submitSupplierReturn').disabled=true;}
}
function updateSupplierReturnQuantity(){
 const r=srRejected.find(x=>String(x.receipt_item_id)===srEl('returnRejectedItem')?.value);
 const input=srEl('returnQuantity');
 if(input){input.max=r?.available||0;input.value=r?String(r.available):'';input.disabled=!r;}
 srEl('returnRejectedItem').disabled=!srRejected.length;
 srEl('returnReason').disabled=!r;
 srEl('returnRemarks').disabled=!r;
 srEl('submitSupplierReturn').disabled=!r;
 if(srEl('returnAvailableInfo'))srEl('returnAvailableInfo').textContent=r?`Available to return: ${r.available} rejected unit(s).`:'';
}
document.addEventListener('DOMContentLoaded',()=>{
 srEl('refreshSupplierReturns')?.addEventListener('click',loadSupplierReturns);
 srEl('supplierReturnStatusFilter')?.addEventListener('change',renderSupplierReturns);
 srEl('newSupplierReturn')?.addEventListener('click',openSupplierReturnForm);
 srEl('returnRejectedItem')?.addEventListener('change',updateSupplierReturnQuantity);
 const close=()=>{if(srBusy)return; ++srLoadToken; srEl('supplierReturnModal').hidden=true;};
 srEl('closeSupplierReturn')?.addEventListener('click',close);
 srEl('cancelSupplierReturn')?.addEventListener('click',close);
 srEl('supplierReturnForm')?.addEventListener('submit',async ev=>{
  ev.preventDefault();
  if(!canManageSupplierReturns || srBusy)return;
  const selected=srRejected.find(x=>String(x.receipt_item_id)===srEl('returnRejectedItem').value);
  const qty=Number(srEl('returnQuantity').value);
  const msg=srEl('returnFormMessage');
  if(!selected||!Number.isSafeInteger(qty)||qty<1||qty>selected.available){msg.textContent='Enter a valid quantity within the available rejected amount.';return;}
  const btn=srEl('submitSupplierReturn');srBusy=true;btn.disabled=true;srEl('cancelSupplierReturn').disabled=true;srEl('closeSupplierReturn').disabled=true;
  try{
   const {error}=await supabase.rpc('create_supplier_return',{p_receipt_item_id:selected.receipt_item_id,p_quantity:qty,p_reason:srEl('returnReason').value,p_remarks:srEl('returnRemarks').value.trim()||null});
   if(error)throw error;
   srBusy=false;close();srEl('supplierReturnForm').reset();await loadSupplierReturns();deliveryMessage('Supplier return created successfully.');
  }catch(e){msg.textContent=`Unable to create return: ${e.message}`;}finally{srBusy=false;btn.disabled=srEl('supplierReturnModal').hidden;srEl('cancelSupplierReturn').disabled=false;srEl('closeSupplierReturn').disabled=false;}
 });
});

// Shared themed dialogs for Delivery. Native dialog provides focus containment.
let deliveryDialogQueue = Promise.resolve();
function showDeliveryDialog(message, confirmation = false) {
  const task = () => new Promise(resolve => {
    const dialog = document.getElementById('pitakeDeliveryMessage');
    const cancel = document.getElementById('pitakeMessageCancel');
    document.getElementById('pitakeMessageTitle').textContent = confirmation ? 'Confirm action' : 'Delivery notification';
    document.getElementById('pitakeMessageText').textContent = String(message);
    cancel.hidden = !confirmation;
    document.getElementById('pitakeMessageOK').textContent = confirmation ? 'Confirm' : 'OK';
    dialog.returnValue = '';
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'ok'), {once:true});
    dialog.showModal();
  });
  const result = deliveryDialogQueue.then(task);
  deliveryDialogQueue = result.catch(console.error);
  return result;
}
function deliveryMessage(message) { return showDeliveryDialog(message); }
function deliveryConfirm(message) { return showDeliveryDialog(message, true); }


/* ==========================================
   SUPPLIER REPLACEMENT INTEGRATION
   ========================================== */

let replacementContext = null;
let replacementCandidates = [];
let replacementBusy = false;
let replacementLoadToken = 0;

function replacementEl(id) {
    return document.getElementById(id);
}

function closeSupplierReplacement() {
    if (replacementBusy) return;

    ++replacementLoadToken;
    replacementContext = null;
    replacementCandidates = [];

    replacementEl('supplierReplacementModal').hidden = true;
}

function renderReplacementHistory(records) {
    const container = replacementEl('replacementHistory');
    container.replaceChildren();

    if (!records.length) {
        container.textContent = 'No verified replacements yet.';
        return;
    }

    for (const record of records) {
        const card = document.createElement('div');
        card.className = 'replacement-history-record';

        const title = document.createElement('strong');
        title.textContent =
            record.goods_receipt_items?.goods_receipts?.receipt_number
            || `Receipt item #${record.receipt_item_id}`;

        const quantity = document.createElement('p');
        quantity.textContent =
            `Verified quantity: ${record.quantity_replaced}`;

        const date = document.createElement('small');
        date.textContent = record.created_at
            ? new Date(record.created_at).toLocaleString('en-PH')
            : '';

        card.append(title, quantity, date);
        container.append(card);
    }
}

function updateReplacementQuantity() {
    const selected = replacementCandidates.find(
        row => String(row.receipt_item_id) ===
            replacementEl('replacementReceipt').value
    );

    const input = replacementEl('replacementQuantity');
    const button = replacementEl('submitSupplierReplacement');

    const maximum = selected && replacementContext
        ? Math.min(
            selected.available,
            replacementContext.outstanding
        )
        : 0;

    input.max = maximum;
    input.value = maximum > 0 ? String(maximum) : '';
    input.disabled = maximum <= 0 || replacementBusy;

    button.disabled =
        maximum <= 0 ||
        replacementBusy ||
        !replacementContext?.editable;

    replacementEl('replacementReceiptInfo').textContent =
        selected
            ? `${selected.available} accepted unit(s) available for verification.`
            : 'No replacement receipt selected.';
}

async function openSupplierReplacement(returnRecord, editable) {
    if (replacementBusy) return;

    const token = ++replacementLoadToken;
    const modal = replacementEl('supplierReplacementModal');
    const message = replacementEl('replacementFormMessage');
    const select = replacementEl('replacementReceipt');
    const submit = replacementEl('submitSupplierReplacement');

    replacementContext = null;
    replacementCandidates = [];

    replacementEl('supplierReplacementForm').reset();

    replacementEl('supplierReplacementTitle').textContent =
        editable ? 'Verify Replacement' : 'Replacement Details';

    replacementEl('replacementReturnInfo').textContent =
        returnRecord.return_number;

    replacementEl('replacementReturned').textContent =
        returnRecord.quantity_returned;

    replacementEl('replacementVerified').textContent = '-';
    replacementEl('replacementOutstanding').textContent = '-';

    replacementEl('replacementHistory').textContent =
        'Loading verification history...';

    replacementEl('replacementReceiptInfo').textContent = '';

    select.replaceChildren(new Option('Loading receipts...', ''));
    select.disabled = true;

    replacementEl('replacementQuantity').disabled = true;

    submit.disabled = true;
    submit.hidden = !editable;

    message.textContent = 'Loading replacement details...';
    modal.hidden = false;

    try {
        const { data: current, error: currentError } =
            await supabase
                .from('supplier_returns')
                .select(
                    'return_id, return_number, receipt_item_id, ' +
                    'quantity_returned, status, created_at'
                )
                .eq('return_id', returnRecord.return_id)
                .single();

        if (currentError) throw currentError;

        const history = await fetchReportPages(
            'supplier_return_replacements',
            'replacement_id, return_id, receipt_item_id, ' +
            'quantity_replaced, created_at, ' +
            'goods_receipt_items (goods_receipts (receipt_number))',
            q => q.eq('return_id', current.return_id)
                  .order('replacement_id')
        );

        if (token !== replacementLoadToken) return;

        const verified = history.reduce(
            (sum, row) => sum + Number(row.quantity_replaced),
            0
        );

        const outstanding = Math.max(
            0,
            Number(current.quantity_returned) - verified
        );

        const allowed =
            editable &&
            canManageSupplierReturns &&
            current.status === 'Awaiting Replacement' &&
            outstanding > 0;

        replacementContext = {
            record: current,
            verified,
            outstanding,
            editable: allowed
        };

        replacementEl('replacementReturned').textContent =
            current.quantity_returned;

        replacementEl('replacementVerified').textContent =
            verified;

        replacementEl('replacementOutstanding').textContent =
            outstanding;

        renderReplacementHistory(history);

        submit.hidden = !allowed;

        if (!allowed) {
            select.replaceChildren(
                new Option('Read-only replacement details', '')
            );

            message.textContent =
                `Return status: ${current.status}`;

            return;
        }

        const { data: original, error: originalError } =
            await supabase
                .from('goods_receipt_items')
                .select('receipt_item_id, po_item_id')
                .eq('receipt_item_id', current.receipt_item_id)
                .single();

        if (originalError) throw originalError;

        const receipts = await fetchReportPages(
            'goods_receipt_items',
            'receipt_item_id, receipt_id, po_item_id, ' +
            'quantity_accepted, ' +
            'goods_receipts!inner (' +
                'receipt_number, received_date, ' +
                'inspection_status, receiving_status, remarks' +
            ')',
            q => q
                .eq('po_item_id', original.po_item_id)
                .neq('receipt_item_id', current.receipt_item_id)
                .gt('quantity_accepted', 0)
                .eq('goods_receipts.inspection_status', 'Completed')
                .in('goods_receipts.receiving_status', [
                    'Accepted',
                    'Lacking'
                ])
                .gt('goods_receipts.received_date', current.created_at)
                .order('receipt_item_id')
        );

        if (token !== replacementLoadToken) return;

        const used = new Map();

        if (receipts.length) {
            const ids = receipts.map(row => row.receipt_item_id);

            // Batch queries to avoid oversized request URLs.
            for (let i = 0; i < ids.length; i += 100) {
                const batch = ids.slice(i, i + 100);

                const mappings = await fetchReportPages(
                    'supplier_return_replacements',
                    'replacement_id, receipt_item_id, quantity_replaced',
                    q => q.in('receipt_item_id', batch)
                          .order('replacement_id')
                );

                for (const row of mappings) {
                    const key = String(row.receipt_item_id);

                    used.set(
                        key,
                        (used.get(key) || 0) +
                        Number(row.quantity_replaced)
                    );
                }
            }
        }

        if (token !== replacementLoadToken) return;

        const alreadyLinked = new Set(
            history.map(row => String(row.receipt_item_id))
        );

        replacementCandidates = receipts
            .map(row => ({
                ...row,
                available: Math.max(
                    0,
                    Number(row.quantity_accepted) -
                    (used.get(String(row.receipt_item_id)) || 0)
                )
            }))
            .filter(row =>
                row.available > 0 &&
                !alreadyLinked.has(String(row.receipt_item_id))
            );

        select.replaceChildren(
            new Option('Select replacement receipt', '')
        );

        for (const row of replacementCandidates) {
            const receipt = row.goods_receipts;

            const label =
                `${receipt.receipt_number} - ` +
                `${row.available} available` +
                (receipt.remarks ? ` - ${receipt.remarks}` : '');

            select.add(
                new Option(label, String(row.receipt_item_id))
            );
        }

        select.disabled = !replacementCandidates.length;

        message.textContent = replacementCandidates.length
            ? 'Select the receipt containing the actual replacement goods.'
            : 'No eligible unallocated replacement receipts found.';

        updateReplacementQuantity();

    } catch (error) {
        if (token !== replacementLoadToken) return;

        console.error('Replacement loading:', error);

        replacementContext = null;
        replacementCandidates = [];

        submit.disabled = true;
        select.disabled = true;

        message.textContent =
            `Unable to load replacements: ${error.message}`;
    }
}

async function submitSupplierReplacement(event) {
    event.preventDefault();

    if (
        replacementBusy ||
        !canManageSupplierReturns ||
        !replacementContext?.editable
    ) return;

    const selected = replacementCandidates.find(
        row => String(row.receipt_item_id) ===
            replacementEl('replacementReceipt').value
    );

    const quantity = Number(
        replacementEl('replacementQuantity').value
    );

    const message = replacementEl('replacementFormMessage');

    if (
        !selected ||
        !Number.isSafeInteger(quantity) ||
        quantity < 1 ||
        quantity > selected.available ||
        quantity > replacementContext.outstanding
    ) {
        message.textContent = 'Enter a valid replacement quantity.';
        return;
    }

    const current = replacementContext.record;
    const submit = replacementEl('submitSupplierReplacement');
    const cancel = replacementEl('cancelSupplierReplacement');
    const close = replacementEl('closeSupplierReplacement');
    const select = replacementEl('replacementReceipt');
    const input = replacementEl('replacementQuantity');

    replacementBusy = true;

    submit.disabled = true;
    cancel.disabled = true;
    close.disabled = true;
    select.disabled = true;
    input.disabled = true;

    let saved = false;

    try {
        const confirmed = await deliveryConfirm(
            `Verify ${quantity} replacement unit(s) from ` +
            `${selected.goods_receipts.receipt_number} for ` +
            `${current.return_number}? ` +
            'This will not increase inventory again.'
        );

        if (!confirmed) return;

        message.textContent = 'Verifying replacement...';

        const { data, error } = await supabase.rpc(
            'verify_supplier_return_replacement',
            {
                p_return_id: current.return_id,
                p_receipt_item_id: selected.receipt_item_id,
                p_quantity: quantity
            }
        );

        if (error) throw error;

        saved = true;

        replacementBusy = false;
        closeSupplierReplacement();

        await loadSupplierReturns();

        deliveryMessage(
            data?.status === 'Completed'
                ? 'Replacement verified. Supplier return completed successfully.'
                : `Replacement verified. ${data?.remaining_quantity ?? '?'} unit(s) remaining.`
        );

    } catch (error) {
        console.error('Replacement verification:', error);

        if (saved) {
            deliveryMessage(
                'Replacement saved, but the interface could not refresh. Reload the page.'
            );
        } else {
            message.textContent =
                `Unable to verify replacement: ${error.message}`;
        }

    } finally {
        replacementBusy = false;

        cancel.disabled = false;
        close.disabled = false;

        if (!saved) {
            select.disabled = !replacementCandidates.length;
            updateReplacementQuantity();
        }
    }
}

document.addEventListener('DOMContentLoaded', () => {
    replacementEl('closeSupplierReplacement')
        ?.addEventListener('click', closeSupplierReplacement);

    replacementEl('cancelSupplierReplacement')
        ?.addEventListener('click', closeSupplierReplacement);

    replacementEl('replacementReceipt')
        ?.addEventListener('change', updateReplacementQuantity);

    replacementEl('supplierReplacementForm')
        ?.addEventListener('submit', submitSupplierReplacement);
});


/* ==========================================
   DELIVERY PAGINATION ENGINE V1
   ========================================== */

const deliveryPaginationState = new Map();
const DELIVERY_PAGE_SIZE = 10;

function paginateDeliveryRecords(
    key,
    records,
    countId,
    recordLabel,
    render,
    filterKey = ""
) {
    let state = deliveryPaginationState.get(key);

    if (!state || state.filterKey !== filterKey) {
        state = {
            page: 1,
            filterKey
        };

        deliveryPaginationState.set(key, state);
    }

    const total = records.length;
    const totalPages = Math.max(
        1,
        Math.ceil(total / DELIVERY_PAGE_SIZE)
    );

    state.page = Math.max(
        1,
        Math.min(state.page, totalPages)
    );

    const start = (state.page - 1) * DELIVERY_PAGE_SIZE;
    const end = Math.min(start + DELIVERY_PAGE_SIZE, total);

    const countLabel = document.getElementById(countId);

    if (countLabel) {
        countLabel.textContent = total
            ? `Showing ${start + 1}-${end} of ${total} ${recordLabel}`
            : `Showing 0 of 0 ${recordLabel}`;

        const footer = countLabel.closest(".delivery-table-footer")
            || countLabel.parentElement;

        footer.classList.add("delivery-pagination");

        let buttons = document.getElementById(
            `deliveryPagination-${key}`
        );

        if (!buttons) {
            buttons = document.createElement("div");
            buttons.id = `deliveryPagination-${key}`;
            buttons.className = "delivery-page-buttons";
            buttons.setAttribute("role", "group");
            buttons.setAttribute("aria-label", "Table pagination");

            footer.appendChild(buttons);
        }

        buttons.replaceChildren();

        const addButton = (
            label,
            targetPage,
            disabled = false,
            active = false
        ) => {
            const button = document.createElement("button");

            button.type = "button";
            button.className = "delivery-page-btn";
            button.textContent = label;
            button.disabled = disabled;

            if (active) {
                button.classList.add("active");
                button.setAttribute("aria-current", "page");
            }

            button.addEventListener("click", () => {
                state.page = targetPage;
                render();
            });

            buttons.appendChild(button);
        };

        addButton(
            "Previous",
            state.page - 1,
            state.page === 1
        );

        const visiblePages = [...new Set([
            1,
            state.page - 2,
            state.page - 1,
            state.page,
            state.page + 1,
            state.page + 2,
            totalPages
        ])]
            .filter(page => page >= 1 && page <= totalPages)
            .sort((a, b) => a - b);

        let previousPage = 0;

        visiblePages.forEach(page => {
            if (previousPage && page - previousPage > 1) {
                const dots = document.createElement("span");
                dots.textContent = "...";
                buttons.appendChild(dots);
            }

            addButton(
                String(page),
                page,
                false,
                page === state.page
            );

            previousPage = page;
        });

        addButton(
            "Next",
            state.page + 1,
            state.page === totalPages
        );
    }

    return records.slice(start, end);
}


/* ==========================================
   SUPPLIER REPORT PAGINATION V1
   ========================================== */

let reportDataReady = false;
let reportAppliedFilter = "";
let reportAppliedDescription = "";
let reportPrinting = false;

function setReportExportEnabled(enabled) {
    for (const id of ["reportCSV", "reportPrint"]) {
        const button = reportNode(id);

        if (button) button.disabled = !enabled;
    }
}

function renderSupplierReportTable(
    records,
    emptyMessage = "No delivery records match these filters."
) {
    const body = reportNode("reportRows");

    if (!body) return;

    body.replaceChildren();

    if (!records.length) {
        const tr = body.insertRow();
        const td = tr.insertCell();

        td.colSpan = 9;
        td.className = "delivery-empty";
        td.textContent = emptyMessage;

        return;
    }

    for (const row of records) {
        const tr = body.insertRow();

        const values = [
            row.receipt,
            row.date,
            row.po,
            row.supplier,
            row.product,
            row.received,
            row.accepted,
            row.rejected
        ];

        values.forEach(value => {
            const td = tr.insertCell();
            td.textContent = reportText(value);
        });

        const statusCell = tr.insertCell();
        const badge = document.createElement("span");

        badge.className = "delivery-status";

        const classes = {
            "Completed": "delivery-status-completed",
            "Pending": "delivery-status-pending"
        };

        if (classes[row.inspection]) {
            badge.classList.add(classes[row.inspection]);
        }

        badge.textContent = row.inspection || "Unknown";

        statusCell.append(badge);
    }
}

function renderSupplierReportPage() {
    if (!reportDataReady || reportPrinting) return;

    const pageRows = paginateDeliveryRecords(
        "reports",
        reportExportRows,
        "supplierReportCount",
        "receipt item records",
        renderSupplierReportPage,
        reportAppliedFilter
    );

    renderSupplierReportTable(pageRows);
}

function prepareSupplierReportPrint() {
    const section = reportNode("deliveryReportsSection");

    if (!section || section.hidden ||
        reportLoading || !reportDataReady ||
        !reportExportRows.length || reportPrinting) {
        return;
    }

    reportPrinting = true;

    // Print the complete filtered dataset.
    renderSupplierReportTable(reportExportRows);
}

function restoreSupplierReportPage() {
    if (!reportPrinting) return;

    reportPrinting = false;

    // Restore the page selected before printing.
    renderSupplierReportPage();
}

function printFullSupplierReport() {
    if (reportLoading || !reportDataReady ||
        !reportExportRows.length) return;

    prepareSupplierReportPrint();

    try {
        window.print();
    } finally {
        restoreSupplierReportPage();
    }
}

window.addEventListener(
    "beforeprint",
    prepareSupplierReportPrint
);

window.addEventListener(
    "afterprint",
    restoreSupplierReportPage
);

document.addEventListener("DOMContentLoaded", () => {
    setReportExportEnabled(false);
});


/* ==========================================
   SUPPLIER REPORT AUTO FILTER V1
   ========================================== */

let reportFilterTimer = null;
let reportReloadPending = false;

function scheduleSupplierReportRefresh() {
    clearTimeout(reportFilterTimer);

    reportDataReady = false;
    setReportExportEnabled(false);

    if (reportLoading) {
        reportReloadPending = true;
        return;
    }

    const message = reportNode("reportMessage");

    if (message) {
        message.textContent = "Updating supplier reports...";
    }

    renderSupplierReportTable(
        [],
        "Updating report results..."
    );

    deliveryPaginationState.delete("reports");

    paginateDeliveryRecords(
        "reports",
        [],
        "supplierReportCount",
        "receipt item records",
        renderSupplierReportPage,
        "updating"
    );

    reportFilterTimer = setTimeout(() => {
        loadDeliveryReports();
    }, 350);
}


/* DELIVERY SCOPED DATA ACCESS V1 */

async function deliveryReadRPC(name) {
    const result = [];

    for (let offset = 0; ; offset += 1000) {
        const { data, error } = await supabase
            .rpc(name)
            .range(offset, offset + 999);

        if (error) throw error;

        result.push(...(data || []));

        if (!data || data.length < 1000) break;
    }

    return result;
}

async function deliveryReadOrderItems() {
    const rows = await deliveryReadRPC(
        "delivery_list_purchase_order_items"
    );

    const ids = [...new Set(
        rows.map(row => row.item_id).filter(id => id != null)
    )];

    const names = new Map();

    for (let i = 0; i < ids.length; i += 100) {
        const batch = ids.slice(i, i + 100);

        const { data, error } = await supabase
            .from("items")
            .select("item_id, item_name")
            .in("item_id", batch);

        if (error) throw error;

        for (const item of data || []) {
            names.set(String(item.item_id), item.item_name);
        }
    }

    return rows.map(row => ({
        ...row,
        items: {
            item_name: names.get(String(row.item_id)) || "Unknown Product"
        }
    }));
}

async function deliveryAttachOrderItems(rows) {
    const orderItems = await deliveryReadOrderItems();

    const map = new Map(
        orderItems.map(i => [String(i.po_item_id), i])
    );

    return rows.map(row => ({
        ...row,
        purchase_order_items:
            map.get(String(row.po_item_id)) || null
    }));
}