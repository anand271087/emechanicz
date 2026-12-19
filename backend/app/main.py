import logging

from fastapi import Depends, FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles

from app.config import settings
from app.deps import require_module
from app.routers import (admin, inventory, projects, tasks, customer_pos, customers, dashboard, delivery_challans, document_studio, documents,
                         email, item_descriptions, parts, pricing, purchase_orders, quote_import, quotes,
                         leave, machine_jobs, material_requests, my_work, people, pursuits, vendor_projects)
from app.services.pdf import STATIC_DIR

log = logging.getLogger("emechanicz")

app = FastAPI(title="ETS Hub API (Emechanicz CRM)")


@app.middleware("http")
async def json_errors(request: Request, call_next):
    # Registered before CORS so CORS wraps it and error responses keep their CORS headers.
    try:
        return await call_next(request)
    except Exception:
        log.exception("Unhandled error on %s %s", request.method, request.url.path)
        return JSONResponse(
            {"detail": "Something went wrong on the server. Try again, or contact your admin."},
            status_code=500)


app.add_middleware(
    CORSMiddleware,
    allow_origins=[o.strip() for o in settings.cors_origins.split(",")],
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["Content-Disposition"],
)


quotations = [Depends(require_module("quotations"))]
app.include_router(customers.router)
app.include_router(quote_import.router, dependencies=quotations)
app.include_router(quotes.router, dependencies=quotations)
app.include_router(documents.router, dependencies=quotations)
app.include_router(email.router, dependencies=quotations)
app.include_router(pricing.router, dependencies=quotations)
app.include_router(purchase_orders.router, dependencies=[Depends(require_module("purchase_orders"))])
app.include_router(customer_pos.router, dependencies=[Depends(require_module("customer_pos"))])
app.include_router(document_studio.router, dependencies=[Depends(require_module("documents"))])
app.include_router(delivery_challans.router, dependencies=[Depends(require_module("delivery_challans"))])
app.include_router(leave.router, dependencies=[Depends(require_module("leave"))])
app.include_router(people.router)
app.include_router(material_requests.router)
app.include_router(machine_jobs.router)
app.include_router(my_work.router)
app.include_router(inventory.router, dependencies=[Depends(require_module("inventory"))])
app.include_router(inventory.options_router)
app.include_router(tasks.router, dependencies=[Depends(require_module("tasks"))])
app.include_router(projects.router, dependencies=[Depends(require_module("projects"))])
app.include_router(vendor_projects.router, dependencies=[Depends(require_module("subvendor_projects"))])
app.include_router(pursuits.router, dependencies=[Depends(require_module("pursuits"))])
app.include_router(admin.router)
app.include_router(item_descriptions.router)
app.include_router(dashboard.router)
app.include_router(parts.router)
app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")


@app.get("/api/v1/health")
def health():
    return {"status": "ok", "version": "2026-12-03"}
