-- Who a standing rule has decided about on a day: a message was tried, none was needed, or a limit said no.
CREATE TABLE rule_checks (rule TEXT, day TEXT, user_id TEXT, PRIMARY KEY (rule, day, user_id));
