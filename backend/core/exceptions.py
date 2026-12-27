"""Errores de aplicación independientes de una representación HTTP futura."""


class ServiceError(ValueError):
    def __init__(self, code, *, conflicts=()):
        self.code = code
        self.conflicts = tuple(conflicts)
        super().__init__(code)
