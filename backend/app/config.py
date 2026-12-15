"""AeroNexus AI — Python FastAPI Configuration."""
import os

DATABASE_URL = os.getenv("AERONEXUS_DATABASE_URL", "sqlite:///./data/aeronexus_py.db")
GRAVITY_M_S2 = 9.80665
AIR_DENSITY_KG_M3 = 1.225
DEFAULT_DT_S = 0.02
HARDWARE_INTERFACE_ENABLED = False  # Strictly disabled in research/simulation platform
