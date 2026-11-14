from fastapi import APIRouter

from app.core.rate_limit import limiter

router = APIRouter()


@router.get("/health", tags=["health"])
@router.get("/api/v1/health", tags=["health"])
@limiter.exempt
async def health() -> dict[str, str]:
    return {"status": "ok"}
