import os
import sys

from app import create_app

app = create_app()

if __name__ == "__main__":
    is_frozen = getattr(sys, "frozen", False)
    debug = False if is_frozen else os.getenv("FLASK_DEBUG") == "1"
    app.run(
        host=os.getenv("HOST", "127.0.0.1"),
        port=int(os.getenv("PORT", "5000")),
        debug=debug,
        use_reloader=debug,
        threaded=True,
    )
