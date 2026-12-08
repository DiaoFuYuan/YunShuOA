-- 弃降管理本网/异网号码字段支持「本网号码/异网号码」双号码格式(如18900000000/15300000000)
ALTER TABLE sc_qjgl MODIFY local_number VARCHAR(50) NULL COMMENT '本网号码(11位号码,或双号码格式)';
ALTER TABLE sc_qjgl MODIFY remote_number VARCHAR(50) NULL COMMENT '异网号码(11位号码,或双号码格式)';
