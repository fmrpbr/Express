package com.fmrpbr.express.v2;

import java.util.Calendar;
import java.util.TimeZone;

final class ExpressQuietHours {
    private ExpressQuietHours() {}

    static boolean activeAt(long timestamp) {
        Calendar time = Calendar.getInstance(TimeZone.getTimeZone("America/Sao_Paulo"));
        time.setTimeInMillis(timestamp);
        return time.get(Calendar.HOUR_OF_DAY) * 60 + time.get(Calendar.MINUTE) < 390;
    }
}
