-- ============================================================================
-- 业务流程绑定与流程实例表
-- 说明: 用于将审核流程绑定到具体业务，并记录审核实例
-- 数据库: workflow_db
-- ============================================================================

-- ----------------------------
-- 业务流程绑定表
-- 说明: 记录哪个业务类型使用哪个流程定义
-- ----------------------------
drop table if exists wf_biz_binding;
create table wf_biz_binding (
  id                    int           not null auto_increment comment '主键ID',
  biz_type              varchar(50)   not null                comment '业务类型标识（如: jk_sjxs, jk_workflow）',
  flow_definition_id    int           not null                comment '流程定义ID',
  is_active             tinyint(1)    default 1               comment '是否启用（0=禁用, 1=启用）',
  description           text          default null            comment '绑定说明',
  created_at            datetime      not null default current_timestamp comment '创建时间',
  updated_at            datetime      not null default current_timestamp on update current_timestamp comment '更新时间',
  primary key (id),
  key idx_biz_type (biz_type),
  key idx_flow_definition_id (flow_definition_id),
  unique key uk_biz_flow (biz_type, flow_definition_id)
) engine=innodb auto_increment=1 default charset=utf8mb4 comment = '业务流程绑定表';

-- ----------------------------
-- 流程实例表
-- 说明: 记录每条业务记录的审核状态
-- ----------------------------
drop table if exists wf_instance;
create table wf_instance (
  id                    int           not null auto_increment comment '主键ID',
  flow_definition_id    int           not null                comment '流程定义ID',
  biz_type              varchar(50)   not null                comment '业务类型标识',
  biz_id                int           not null                comment '业务记录ID',
  title                 varchar(200)  default null            comment '流程标题（如：工单号）',
  submitter_id          int           not null                comment '提交人ID',
  current_node_id       int           default null            comment '当前节点ID',
  status                varchar(20)   default 'pending'       comment '流程状态: pending=进行中, approved=已通过, rejected=已拒绝, cancelled=已取消',
  created_at            datetime      not null default current_timestamp comment '创建时间',
  updated_at            datetime      not null default current_timestamp on update current_timestamp comment '更新时间',
  primary key (id),
  key idx_flow_definition_id (flow_definition_id),
  key idx_biz_type_id (biz_type, biz_id),
  key idx_submitter_id (submitter_id),
  key idx_current_node_id (current_node_id),
  key idx_status (status)
) engine=innodb auto_increment=1 default charset=utf8mb4 comment = '流程实例表';

-- ----------------------------
-- 流程实例记录表
-- 说明: 记录每一步的审核操作
-- ----------------------------
drop table if exists wf_instance_record;
create table wf_instance_record (
  id                    int           not null auto_increment comment '主键ID',
  instance_id           int           not null                comment '流程实例ID',
  node_id               int           not null                comment '节点ID',
  approver_id           int           not null                comment '审批人ID',
  action                varchar(20)   not null                comment '审批动作: approve=通过, reject=驳回, delegate=转办, cc=抄送',
  comment               text          default null            comment '审批意见',
  created_at            datetime      not null default current_timestamp comment '创建时间',
  primary key (id),
  key idx_instance_id (instance_id),
  key idx_node_id (node_id),
  key idx_approver_id (approver_id)
) engine=innodb auto_increment=1 default charset=utf8mb4 comment = '流程实例记录表';

-- ----------------------------
-- 外键约束
-- ----------------------------
alter table wf_biz_binding add constraint fk_biz_binding_flow_def foreign key (flow_definition_id) references wf_flow_definition (id) on delete cascade;
alter table wf_instance add constraint fk_instance_flow_def foreign key (flow_definition_id) references wf_flow_definition (id) on delete cascade;
alter table wf_instance add constraint fk_instance_current_node foreign key (current_node_id) references wf_flow_node (id) on delete set null;
alter table wf_instance_record add constraint fk_record_instance foreign key (instance_id) references wf_instance (id) on delete cascade;
alter table wf_instance_record add constraint fk_record_node foreign key (node_id) references wf_flow_node (id) on delete cascade;
