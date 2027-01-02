package com.happyvertical.smrt.androidhost

/** Decisions about the computer, free of Android so they can be unit tested. */
internal object ComputerPolicy {
    /** What the app's Node says of the computer. */
    enum class State(val wire: String) {
        NONE("none"),
        CONNECTING("connecting"),
        CONNECTED("connected"),
        OFFLINE("offline"),

        /** The computer said so itself. Nothing else ends a pairing. */
        REMOVED("removed"),
        ;

        val paired get() = this != NONE && this != REMOVED

        companion object {
            fun of(wire: String?) = entries.firstOrNull { it.wire == wire }
        }
    }

    enum class Screen { STARTING, PAIR, PAIRING, SEARCHING, OFFLINE, PAGE }

    fun screen(state: State?, pairing: Boolean): Screen = when {
        state == null -> Screen.STARTING
        pairing -> Screen.PAIRING
        !state.paired -> Screen.PAIR
        state == State.CONNECTED -> Screen.PAGE
        state == State.OFFLINE -> Screen.OFFLINE
        else -> Screen.SEARCHING
    }

    /** Null asks the owner. Who has data here already is not asked. */
    fun place(saved: String?, hasData: Boolean): Place? =
        Place.entries.firstOrNull { it.name == saved } ?: Place.PHONE.takeIf { hasData }

    /** What to say when pairing failed. */
    fun problem(code: String?): Int = when (code) {
        "code_unreadable", "code_invalid" -> R.string.pair_unreadable
        "code_expired" -> R.string.pair_expired
        "code_used" -> R.string.pair_used
        "computer_offline" -> R.string.pair_offline
        else -> R.string.pair_failed
    }

    /** A signed ticket: three parts of base64url. Other QR codes are ignored. */
    fun isCode(text: String?): Boolean = text != null && CODE.matches(text.trim())

    private val CODE = Regex("[A-Za-z0-9_-]{16,}\\.[A-Za-z0-9_-]{16,}\\.[A-Za-z0-9_-]{16,}")
}
